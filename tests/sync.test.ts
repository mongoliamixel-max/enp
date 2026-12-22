import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { syncEmployees } from "@/server/timely/sync";
import { createTask } from "@/server/tasks";
import { enqueue } from "@/server/notifications/outbox";
import { MOCK_WORKERS } from "@/server/timely/mock";
import { actorOf, json, mkDept, mkEmp, mockFetch, resetDb, setLiveTimely, setMockTimely, tokenOk } from "./helpers";

const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  setMockTimely();
});
beforeEach(async () => {
  await resetDb();
  globalThis.fetch = realFetch;
  setMockTimely();
});

const worker = (id: number, extra: Record<string, unknown> = {}) => ({
  workerId: id,
  firstname: `Нэр${id}`,
  lastname: "Овог",
  phone: `9911${String(id).padStart(4, "0")}`,
  register: "УБ00000000",
  tinNumber: "999",
  position: "Ажилтан",
  isFullTime: true,
  employmentStatus: "Үндсэн",
  division: { id: 7, name: "Борлуулалт" },
  annualLeave: { remainingDays: 3 },
  ...extra,
});

function serveEmployees(list: unknown[] | (() => Response)) {
  return mockFetch((url) => {
    if (url.endsWith("/auth/token")) return tokenOk();
    if (url.endsWith("/employees")) return typeof list === "function" ? list() : json(200, { success: true, showMessage: true, message: "ok", result: list });
    return json(404, {});
  });
}

describe("Туршилтын (mock) Timely синк", () => {
  it("тодорхой шошготой туршилтын ажилтнуудыг идэвхжүүлээгүй төлөвтэй үүсгэнэ", async () => {
    const r = await syncEmployees(null);
    expect(r).toMatchObject({ ok: true, source: "MOCK", complete: true, created: MOCK_WORKERS.length });
    const emps = await prisma.employee.findMany();
    expect(emps.every((e) => e.dataSource === "MOCK" && e.passwordHash === null && e.isActive)).toBe(true);
    expect((await prisma.department.findMany()).every((d) => d.name.includes("туршилт"))).toBe(true);
  });
});

describe("Жинхэнэ Timely синк (fetch mock)", () => {
  it("шинэ ажилтныг үүсгэж, зөвхөн шаардлагатай талбарыг хадгална; утсаар гараар үүсгэсэнтэй холбоно", async () => {
    setLiveTimely();
    const existing = await mkEmp("Гараар", { activated: true });
    await prisma.employee.update({ where: { id: existing.id }, data: { phone: "99110002" } });
    serveEmployees([worker(1), worker(2)]);
    const r = await syncEmployees(null);
    expect(r).toMatchObject({ ok: true, complete: true, fetched: 2, created: 1, updated: 1 });
    const linked = await prisma.employee.findUniqueOrThrow({ where: { id: existing.id } });
    expect(linked.timelyEmployeeId).toBe("2");
    expect(linked.dataSource).toBe("TIMELY");
    const created = await prisma.employee.findUniqueOrThrow({ where: { timelyEmployeeId: "1" } });
    expect(created).toMatchObject({ firstName: "Нэр1", lastName: "Овог", fullName: "Овог Нэр1", passwordHash: null, phone: "99110001" });
    const raw = JSON.stringify(await prisma.employee.findMany());
    expect(raw).not.toMatch(/УБ00000000|remainingDays/);
    expect(await prisma.department.count({ where: { timelyDivisionId: 7 } })).toBe(1);
  });

  it("API алдаатай бол хэнийг ч хаахгүй, юу ч өөрчлөхгүй", async () => {
    setLiveTimely();
    const e = await mkEmp("Тогтвортой", { timelyId: 50, source: "TIMELY" });
    serveEmployees(() => json(500, { success: false, message: "down" }));
    const r = await syncEmployees(null);
    expect(r.ok).toBe(false);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: e.id } })).isActive).toBe(true);
    expect((await prisma.syncRun.findFirstOrThrow()).status).toBe("FAILED");
  });

  it("дутуу жагсаалт (буруу бичлэг, хоосон) үед хандалт цуцлахгүй", async () => {
    setLiveTimely();
    const gone = await mkEmp("Гарсан", { timelyId: 60, source: "TIMELY" });
    serveEmployees([worker(1), { workerId: "x" }]);
    for (let i = 0; i < 3; i++) expect((await syncEmployees(null)).complete).toBe(false);
    serveEmployees([]);
    expect((await syncEmployees(null)).complete).toBe(false);
    const g = await prisma.employee.findUniqueOrThrow({ where: { id: gone.id } });
    expect(g.isActive).toBe(true);
    expect(g.timelyMissingCount).toBe(0);
  });

  it("2 удаагийн бүрэн синкт байхгүй бол хаана: сесс, мэдэгдэл цуцлагдаж, түүх хадгалагдана", async () => {
    setLiveTimely();
    const sales = await mkDept("Борлуулалт");
    const mgr = await actorOf((await mkEmp("Менежер", { roles: ["MANAGER"], departmentId: sales.id, scope: [sales.id], timelyId: 1, source: "TIMELY" })).id);
    const keep = await mkEmp("Үлдэх", { timelyId: 2, source: "TIMELY", departmentId: sales.id });
    const gone = await mkEmp("Гарсан", { timelyId: 3, source: "TIMELY", departmentId: sales.id });
    const manual = await mkEmp("Гараар", { departmentId: sales.id });
    const task = await createTask(mgr, { title: "Тайлан", deadline: null, assigneeIds: [gone.id] });
    await prisma.session.create({ data: { tokenHash: "h1", employeeId: gone.id, expiresAt: new Date(Date.now() + 86400000) } });
    await enqueue(prisma, [{ event: "TASK_UPDATED", employeeId: gone.id, dedupeKey: "pending-1" }]);
    serveEmployees([worker(1), worker(2)]);
    await syncEmployees(null);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: gone.id } })).isActive).toBe(true); // 1st miss: kept
    const r = await syncEmployees(null);
    expect(r.deactivated).toBe(1);
    const g = await prisma.employee.findUniqueOrThrow({ where: { id: gone.id } });
    expect(g).toMatchObject({ isActive: false, deactivationReason: "TIMELY_MISSING" });
    expect(await prisma.session.count({ where: { employeeId: gone.id } })).toBe(0);
    expect((await prisma.notification.findUniqueOrThrow({ where: { dedupeKey: "pending-1" } })).status).toBe("CANCELLED");
    expect(await prisma.task.count({ where: { id: task.id } })).toBe(1);
    expect(await prisma.taskAssignee.count({ where: { employeeId: gone.id } })).toBe(1);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: keep.id } })).isActive).toBe(true);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: manual.id } })).isActive).toBe(true); // manual records untouched
  });

  it("нэг дор олон хүн алга болбол хаахгүй, админд анхааруулна", async () => {
    setLiveTimely();
    for (let i = 1; i <= 10; i++) await mkEmp(`А${i}`, { timelyId: i, source: "TIMELY" });
    serveEmployees([worker(1), worker(2), worker(3), worker(4), worker(5)]);
    await syncEmployees(null);
    const r = await syncEmployees(null);
    expect(r.deactivated).toBe(0);
    expect(r.held).toBe(5);
    expect(await prisma.employee.count({ where: { isActive: true } })).toBe(10);
    expect(await prisma.integrationLog.count({ where: { level: "WARN", operation: "employee-sync" } })).toBeGreaterThan(0);
  });

  it("TIMELY_EMPLOYEE_SYNC_ENABLED=false бол жинхэнэ синк хийхгүй", async () => {
    setLiveTimely({ sync: false });
    const calls = serveEmployees([worker(1)]);
    const r = await syncEmployees(null);
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
