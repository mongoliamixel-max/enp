import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createTask } from "@/server/tasks";
import { cancelRequest, createRequest, decideRequest, requestsToDecide } from "@/server/requests";
import { org, resetDb } from "./helpers";

beforeEach(resetDb);
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);

async function setup() {
  const o = await org();
  const t = await createTask(o.mgr, { title: "Тайлан", deadline: inHours(24), assigneeIds: [o.e1.id] });
  const row = await prisma.taskAssignee.findFirstOrThrow({ where: { taskId: t.id } });
  return { ...o, t, row };
}

describe("Хүсэлт ба шийдвэр", () => {
  it("хугацаа сунгах хүсэлтийг зөвшөөрөхөд ажилтны хугацаа шинэчлэгдэж, мэдэгдэл, аудит үүснэ", async () => {
    const s = await setup();
    const req = await createRequest(s.e1, { type: "EXTEND_DEADLINE", assigneeId: s.row.id, body: "Мэдээлэл дутуу байна", requestedDueAt: inHours(72) });
    expect(req.recipientId).toBe(s.mgr.id); // the task creator decides
    expect(await prisma.notification.count({ where: { eventType: "REQUEST_NEW", employeeId: s.mgr.id } })).toBe(1);
    expect((await requestsToDecide(s.mgr)).map((r) => r.id)).toEqual([req.id]);
    await decideRequest(s.mgr, req.id, "APPROVE", "За");
    const row = await prisma.taskAssignee.findUniqueOrThrow({ where: { id: s.row.id } });
    expect(row.dueAt?.getTime()).toBe(req.requestedDueAt?.getTime());
    expect(await prisma.notification.count({ where: { eventType: "REQUEST_APPROVED", employeeId: s.e1.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "REQUEST_APPROVED", entityId: req.id } })).toBe(1);
    expect(await prisma.taskEvent.count({ where: { action: "EXTENDED" } })).toBe(1);
  });

  it("давхар зөвшөөрөл, эрхгүй хүний шийдвэрийг хориглоно", async () => {
    const s = await setup();
    const req = await createRequest(s.e1, { type: "ISSUE", assigneeId: s.row.id, body: "Компьютер эвдэрсэн" });
    await expect(decideRequest(s.e2, req.id, "APPROVE", null)).rejects.toThrow(/олдсонгүй/);
    await expect(decideRequest(s.out, req.id, "APPROVE", null)).rejects.toThrow(/олдсонгүй/);
    await decideRequest(s.mgr, req.id, "REJECT", "Дараа");
    await expect(decideRequest(s.mgr, req.id, "APPROVE", null)).rejects.toThrow(/аль хэдийн/);
    expect((await prisma.request.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("REJECTED");
    expect(await prisma.notification.count({ where: { eventType: { in: ["REQUEST_APPROVED", "REQUEST_REJECTED"] } } })).toBe(1);
  });

  it("өөрийн бус ажилд хүсэлт гаргахгүй; ижил хүлээгдэж буй хүсэлтийг давхардуулахгүй; буруу хугацааг шалгана", async () => {
    const s = await setup();
    await expect(createRequest(s.e2, { type: "EXTEND_DEADLINE", assigneeId: s.row.id, body: "x x x", requestedDueAt: inHours(72) })).rejects.toThrow();
    await expect(createRequest(s.e1, { type: "EXTEND_DEADLINE", assigneeId: s.row.id, body: "Хугацаа", requestedDueAt: inHours(1) })).rejects.toThrow(/одоогийн/);
    await expect(createRequest(s.e1, { type: "EXTEND_DEADLINE", assigneeId: null, body: "Хугацаа", requestedDueAt: inHours(72) })).rejects.toThrow(/сонгоно/);
    await createRequest(s.e1, { type: "EXTEND_DEADLINE", assigneeId: s.row.id, body: "Хугацаа", requestedDueAt: inHours(72) });
    await expect(createRequest(s.e1, { type: "EXTEND_DEADLINE", assigneeId: s.row.id, body: "Дахиад", requestedDueAt: inHours(80) })).rejects.toThrow(/хүлээгдэж/);
  });

  it("ажилтай холбоогүй асуудлыг хэлтсийн менежер хүлээн авна; менежергүй бол тодорхой алдаа", async () => {
    const s = await setup();
    const r = await createRequest(s.e2, { type: "ISSUE", body: "Принтер ажиллахгүй" });
    expect(r.recipientId).toBe(s.mgr.id);
    await expect(createRequest(s.out, { type: "ISSUE", body: "Асуудал" })).rejects.toThrow(/менежер/);
    await cancelRequest(s.e2, r.id);
    await expect(cancelRequest(s.e2, r.id)).rejects.toThrow();
  });
});
