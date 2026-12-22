// DB locks, overlapping cron runs, manual/scheduled notifications and the
// server-side eligibility rules of the employee picker.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { setSetting } from "@/server/settings";
import { acquireLock, releaseLock, withLock } from "@/server/locks";
import { runJobs } from "@/server/scheduler";
import { createSchedule, nextOccurrence, processDueSchedules, sendNow, setScheduleStatus } from "@/server/notifications/schedules";
import { filterEligible, pickerPeople } from "@/server/directory";
import { ubDate } from "@/lib/format";
import { actorOf, mkEmp, org, resetDb, setLiveTimely, setMockTimely } from "./helpers";

const at = (d: number, h: number, m: number) => ubDate(2026, 12, d, h, m);

beforeEach(async () => {
  await resetDb();
  setMockTimely();
});

describe("Түгжээ (MySQL/MariaDB)", () => {
  it("нэг нэртэй түгжээг зэрэг хоёр авч чадахгүй; хугацаа дуусвал авна", async () => {
    const now = new Date();
    const a = await acquireLock("x", 60_000, now);
    expect(a).not.toBeNull();
    expect(await acquireLock("x", 60_000, now)).toBeNull();
    expect(await acquireLock("x", 60_000, new Date(now.getTime() + 61_000))).not.toBeNull(); // crashed holder
    await releaseLock(a!);
    expect(await withLock("y", 60_000, async () => "ran")).toBe("ran");
  });

  it("зэрэг эхэлсэн хоёр cron-оос нэг нь л ажиллана", async () => {
    const [r1, r2] = await Promise.all([runJobs({ trigger: "CRON" }), runJobs({ trigger: "CRON" })]);
    expect([r1.status, r2.status].filter((s) => s === "LOCKED")).toHaveLength(1);
    expect(await prisma.jobRun.count({ where: { status: "LOCKED" } })).toBe(1);
    // After the first finished, the next run works again (restart-safe).
    expect((await runJobs({ trigger: "CRON" })).status).not.toBe("LOCKED");
  });

  it("dry-run юу ч илгээхгүй", async () => {
    const o = await org();
    await sendNow(o.admin, { title: "Сайн уу", body: "Туршилт", recipientIds: [o.e1.id] });
    const before = await prisma.notification.findMany({ select: { status: true } });
    await runJobs({ trigger: "MANUAL", dryRun: true });
    expect(await prisma.notification.findMany({ select: { status: true } })).toEqual(before);
  });
});

describe("Гараар ба товлосон мэдэгдэл", () => {
  it("зөвхөн админ илгээнэ; хүлээн авагчийг заавал сонгоно; олон хүнд тоо бичиж баталгаажуулна", async () => {
    const o = await org();
    await expect(sendNow(o.mgr, { title: "a", body: "b", recipientIds: [o.e1.id] })).rejects.toThrow();
    await expect(sendNow(o.admin, { title: "a", body: "b", recipientIds: [] })).rejects.toThrow(/Хүлээн авагч/);
    await setSetting("notify.confirmAbove", "2");
    const ids = [o.e1.id, o.e2.id, o.out.id];
    await expect(sendNow(o.admin, { title: "a", body: "b", recipientIds: ids })).rejects.toThrow(/3/);
    const r = await sendNow(o.admin, { title: "a", body: "b", recipientIds: ids, confirmCount: "3" });
    expect(r.count).toBe(3);
    expect(await prisma.notification.count({ where: { batchId: r.batchId, eventType: "MANUAL" } })).toBe(3);
  });

  it("Timely-гүй эсвэл хандалт хаагдсан хүнийг хүлээн авагчаар сонгохыг сервер татгалзана", async () => {
    const o = await org();
    await expect(sendNow(o.admin, { title: "a", body: "b", recipientIds: [o.admin.id] })).rejects.toThrow(/боломжгүй/); // no Timely link
    await prisma.employee.update({ where: { id: o.e2.id }, data: { isActive: false, accessSuspended: true } });
    await expect(sendNow(o.admin, { title: "a", body: "b", recipientIds: [o.e2.id] })).rejects.toThrow(/боломжгүй/);
  });

  it("нэг удаагийн товлолт цагтаа нэг л удаа илгээгдэнэ", async () => {
    const o = await org();
    const s = await createSchedule(o.admin, { title: "Хурал", body: "10 цагт", recipientIds: [o.e1.id, o.e2.id], repeat: "ONCE", date: "2026-12-23", time: "09:30", weekdays: [] }, at(22, 12, 0));
    expect((await processDueSchedules(at(23, 9, 29))).due).toBe(0);
    const r = await processDueSchedules(at(23, 9, 31));
    expect(r).toMatchObject({ sent: 1, recipients: 2 });
    await processDueSchedules(at(23, 9, 35));
    expect(await prisma.notification.count({ where: { scheduleId: s.id } })).toBe(2);
    expect((await prisma.scheduledNotification.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("COMPLETED");
  });

  it("ажлын өдрийн давталт; түр зогсоосон үед илгээхгүй, үргэлжлүүлэхэд алдсаныг нөхөхгүй", async () => {
    const o = await org();
    const s = await createSchedule(o.admin, { title: "Өглөө", body: "Төлөвлөгөө", recipientIds: [o.e1.id], repeat: "WORKDAYS", date: "2026-12-22", time: "08:30", weekdays: [] }, at(22, 12, 0));
    expect(s.nextRunAt?.toISOString()).toBe(at(23, 8, 30).toISOString());
    await processDueSchedules(at(23, 8, 31));
    await setScheduleStatus(o.admin, s.id, "PAUSE");
    expect((await processDueSchedules(at(24, 8, 31))).due).toBe(0);
    await setScheduleStatus(o.admin, s.id, "RESUME", at(24, 12, 0));
    const resumed = await prisma.scheduledNotification.findUniqueOrThrow({ where: { id: s.id } });
    expect(resumed.nextRunAt?.toISOString()).toBe(at(25, 8, 30).toISOString());
    // Saturday/Sunday are skipped.
    expect(nextOccurrence(resumed, at(25, 9, 0))?.toISOString()).toBe(at(28, 8, 30).toISOString());
    expect(await prisma.notification.count({ where: { scheduleId: s.id } })).toBe(1);
  });

  it("cron удаан зогссон бол хуучирсан товлолтыг илгээхгүй", async () => {
    const o = await org();
    const s = await createSchedule(o.admin, { title: "a", body: "b", recipientIds: [o.e1.id], repeat: "ONCE", date: "2026-12-23", time: "09:00", weekdays: [] }, at(22, 12, 0));
    const r = await processDueSchedules(at(23, 13, 0));
    expect(r.skippedLate).toBe(1);
    expect(await prisma.notification.count({ where: { scheduleId: s.id } })).toBe(0);
  });
});

describe("Ажилтан сонгох жагсаалт (сервер дээрх шүүлт)", () => {
  it("менежер зөвхөн өөрийн хүрээнийхийг, админ мэдэгдлийн жагсаалтыг харна", async () => {
    const o = await org();
    const forMgr = (await pickerPeople(o.mgr, "assign")).map((p) => p.name).sort();
    expect(forMgr).toEqual(["Бат", "Дорж", "Сараа"].sort());
    expect(await filterEligible(o.mgr, "assign", [o.out.id])).toEqual([]);
    expect(await pickerPeople(o.e1, "assign")).toEqual([]);
    expect(await pickerPeople(o.mgr, "notify")).toEqual([]); // not an admin
    await prisma.employee.update({ where: { id: o.e1.id }, data: { assignable: false } });
    expect((await pickerPeople(o.mgr, "assign")).some((p) => p.id === o.e1.id)).toBe(false);
  });

  it("жинхэнэ горимд туршилтын бүртгэл харагдахгүй", async () => {
    setLiveTimely();
    const o = await org();
    const t = await mkEmp("Туршилт", { timelyId: 999, source: "TEST" });
    await prisma.employee.update({ where: { id: t.id }, data: { isTestParticipant: true } });
    const admin = await actorOf(o.admin.id);
    const names = (await pickerPeople(admin, "notify")).map((p) => p.name);
    expect(names).not.toContain("Туршилт");
    expect(names).toContain("Сараа");
  });
});
