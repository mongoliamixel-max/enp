import crypto from "crypto";
import { prisma } from "@/server/db";
import { loadActor, type Actor } from "@/server/access";
import { ensureReferenceData } from "@/server/reference-data";
import { resetDispatcherState } from "@/server/notifications/outbox";
import { resetRateLimits } from "@/server/rate-limit";
import { clearTimelyTokenCache } from "@/server/timely/client";
import type { RoleCode } from "@/lib/constants";

export async function resetDb() {
  const db = String(process.env.DATABASE_URL).split("?")[0].split("/").pop() ?? "";
  if (!db.endsWith("_test")) throw new Error("Refusing to wipe a non-test database");
  await prisma.$transaction([
    prisma.btgtSyncTask.deleteMany(),
    prisma.btgtSyncJob.deleteMany(),
    prisma.btgtOrderItem.deleteMany(),
    prisma.btgtOrder.deleteMany(),
    prisma.btgtShipment.deleteMany(),
    prisma.btgtProduct.deleteMany(),
    prisma.btgtCustomerAssignment.deleteMany(),
    prisma.btgtEmployeeAssignment.deleteMany(),
    prisma.btgtCustomer.deleteMany(),
    prisma.btgtEmployee.deleteMany(),
    prisma.btgtSalesDepartment.deleteMany(),
    prisma.btgtSalesChannel.deleteMany(),
    prisma.btgtConnection.deleteMany(),
    prisma.attendanceReminderEvent.deleteMany(),
    prisma.timelyRequestEvent.deleteMany(),
    prisma.taskEvent.deleteMany(),
    prisma.request.deleteMany(),
    prisma.taskAssignee.deleteMany(),
    prisma.task.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.inboxNotification.deleteMany(),
    prisma.pushSubscription.deleteMany(),
    prisma.scheduledNotificationRecipient.deleteMany(),
    prisma.scheduledNotification.deleteMany(),
    prisma.jobLock.deleteMany(),
    prisma.jobRun.deleteMany(),
    prisma.automationRule.deleteMany(),
    prisma.employeeInvitation.deleteMany(),
    prisma.integrationLog.deleteMany(),
    prisma.syncRun.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.session.deleteMany(),
    prisma.managerScope.deleteMany(),
    prisma.employeeRole.deleteMany(),
    prisma.employee.deleteMany(),
    prisma.department.deleteMany(),
    prisma.systemSetting.deleteMany(),
  ]);
  await ensureReferenceData();
  resetDispatcherState();
  resetRateLimits();
  clearTimelyTokenCache();
}

export async function mkDept(name: string) {
  return prisma.department.create({ data: { name, code: `D-${crypto.randomUUID().slice(0, 8)}` } });
}

export async function mkEmp(
  name: string,
  opts: { roles?: RoleCode[]; departmentId?: string | null; activated?: boolean; timelyId?: number | null; managerId?: string; scope?: string[]; source?: string } = {},
) {
  const e = await prisma.employee.create({
    data: {
      employeeCode: `E-${crypto.randomUUID().slice(0, 8)}`,
      fullName: name,
      firstName: name,
      departmentId: opts.departmentId ?? null,
      passwordHash: opts.activated === false ? null : "$2a$04$testtesttesttesttesttu1Yp1xCwqZ2Kq5o3o9pVd6cM3x2a3b4",
      timelyEmployeeId: opts.timelyId ? String(opts.timelyId) : null,
      managerId: opts.managerId ?? null,
      dataSource: opts.source ?? "MANUAL",
    },
  });
  for (const code of ["EMPLOYEE", ...(opts.roles ?? [])] as RoleCode[]) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    await prisma.employeeRole.create({ data: { employeeId: e.id, roleId: role.id } });
  }
  for (const d of opts.scope ?? []) await prisma.managerScope.create({ data: { employeeId: e.id, departmentId: d } });
  return e;
}

export async function actorOf(id: string): Promise<Actor> {
  const a = await loadActor(id);
  if (!a) throw new Error("not an active actor");
  return a;
}

/** A sales department with a manager, two employees, and an outsider in finance. */
export async function org() {
  const sales = await mkDept("Борлуулалт");
  const fin = await mkDept("Санхүү");
  const mgrRow = await mkEmp("Бат", { roles: ["MANAGER"], departmentId: sales.id, scope: [sales.id], timelyId: 101 });
  const e1Row = await mkEmp("Сараа", { departmentId: sales.id, timelyId: 102 });
  const e2Row = await mkEmp("Дорж", { departmentId: sales.id, timelyId: 103 });
  const outRow = await mkEmp("Тэмүүлэн", { departmentId: fin.id, timelyId: 104 });
  const adminRow = await mkEmp("Админ", { roles: ["SYSTEM_ADMIN"], departmentId: fin.id });
  return {
    sales,
    fin,
    mgr: await actorOf(mgrRow.id),
    e1: await actorOf(e1Row.id),
    e2: await actorOf(e2Row.id),
    out: await actorOf(outRow.id),
    admin: await actorOf(adminRow.id),
  };
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

/** Install a fetch mock; returns the list of calls (url, method, headers, parsed body). */
export function mockFetch(handler: Handler) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url, method: init.method ?? "GET", headers, body: init.body ? JSON.parse(String(init.body)) : null });
    return handler(url, init);
  }) as typeof fetch;
  return calls;
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

export const tokenOk = (scopes = ["company:read", "employee:read", "attendance:read", "notification:send"]) =>
  json(200, { success: true, showMessage: true, message: "Амжилттай", result: { accessToken: "eyJhbGciOiJIUzI1NiJ9.e30.sig-sig-sig", tokenType: "Bearer", expiresIn: 3600, scopes } });

export const sentOk = (extra: Record<string, unknown> = {}) =>
  json(200, {
    success: true,
    showMessage: true,
    message: "Амжилттай",
    result: {
      notificationId: 918274,
      recipientCount: 1,
      unmatched: { workerIds: [], phones: [], registers: [], tinNumbers: [], divisionIds: [] },
      quota: { sends: { limit: 100, remaining: 87 }, broadcasts: { limit: 5, remaining: 5 }, resetsAt: "2099-01-01T00:00:00+08:00" },
      ...extra,
    },
  });

export function setLiveTimely(opts: { notifications?: boolean; sync?: boolean } = {}) {
  process.env.TIMELY_API_KEY = "timely_sk_test_0123456789abcdef";
  process.env.TIMELY_MOCK = "false";
  process.env.TIMELY_NOTIFICATIONS_ENABLED = opts.notifications ? "true" : "false";
  process.env.TIMELY_EMPLOYEE_SYNC_ENABLED = opts.sync === false ? "false" : "true";
}

export function setMockTimely() {
  process.env.TIMELY_API_KEY = "";
  process.env.TIMELY_MOCK = "";
  process.env.TIMELY_NOTIFICATIONS_ENABLED = "false";
  process.env.TIMELY_EMPLOYEE_SYNC_ENABLED = "false";
}
