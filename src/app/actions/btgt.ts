"use server";
// BTGT sales analytics actions. Every action checks a btgt.* permission on the
// server, validates input, writes an audit record and returns a short
// Mongolian message (never a raw upstream response, cookie or password).
import { unstable_rethrow } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { prisma } from "@/server/db";
import { audit, isUniqueViolation } from "@/server/audit";
import { AccessError } from "@/server/access";
import { setSetting } from "@/server/settings";
import { logIntegration } from "@/server/integration-log";
import { DomainError } from "@/server/tasks";
import { ubDayKey } from "@/lib/format";
import { run, str } from "@/app/actions/run";
import { requireBtgt } from "@/server/btgt/permissions";
import { btgtEnv, missingConfig } from "@/server/btgt/config";
import { BtgtClient, BtgtConfigError, BtgtLoginError, clearSession } from "@/server/btgt/client";
import { BtgtHttpError, BtgtSessionExpiredError } from "@/server/btgt/http";
import { BtgtParseError, parseShipmentList } from "@/server/btgt/parse";
import { BtgtUrlError } from "@/server/btgt/urls";
import { cancelSyncJob, createSyncJob, jobProgress, retryFailedTasks, runSyncBatch, SyncError, type JobProgress } from "@/server/btgt/sync";
import { isClassificationMode, reclassifyOrders } from "@/server/btgt/classify";

const P = ["/management/sales-analytics"];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function friendly(e: unknown): string {
  if (e instanceof BtgtLoginError) return e.detectedFields.length ? `${e.message} Формд олдсон талбарууд: ${e.detectedFields.join(", ")}` : e.message;
  if (e instanceof BtgtConfigError || e instanceof BtgtSessionExpiredError || e instanceof BtgtHttpError || e instanceof BtgtUrlError || e instanceof BtgtParseError) return e.message;
  return "BTGT-тэй холбогдоход алдаа гарлаа.";
}

async function connect(actorId: string, kind: "TEST" | "CONNECT" | "RECONNECT"): Promise<string> {
  const env = btgtEnv();
  const missing = missingConfig(env);
  if (missing.length) throw new DomainError(`Серверийн орчны хувьсагч дутуу: ${missing.join(", ")}`);
  if (kind === "RECONNECT") await clearSession("DISCONNECTED");
  // TEST does not keep the session; CONNECT/RECONNECT store it encrypted.
  const client = new BtgtClient(env, undefined, undefined, kind !== "TEST");
  const started = Date.now();
  try {
    await client.login();
    const today = ubDayKey(new Date());
    const rows = parseShipmentList(await client.shipmentList(today, today));
    await prisma.btgtConnection.upsert({ where: { id: "default" }, create: { id: "default", lastCheckAt: new Date(), lastError: null }, update: { lastCheckAt: new Date(), lastError: null } });
    await logIntegration({ integration: "BTGT", operation: kind.toLowerCase(), level: "INFO", message: "Холболт амжилттай", durationMs: Date.now() - started });
    await audit(actorId, `BTGT_${kind}`, "INTEGRATION", "BTGT", { ok: true, shipmentsToday: rows.length });
    const persisted = kind !== "TEST" && env.sessionKey.length >= 16;
    return `${kind === "TEST" ? "Холболт амжилттай" : "BTGT-тэй холбогдлоо"}. Өнөөдрийн ачилт: ${rows.length}.${kind !== "TEST" && !persisted ? " (BTGT_SESSION_ENCRYPTION_KEY байхгүй тул сесс хадгалагдахгүй — таталт бүрт дахин нэвтэрнэ.)" : ""}`;
  } catch (e) {
    const msg = friendly(e);
    await prisma.btgtConnection.upsert({ where: { id: "default" }, create: { id: "default", lastCheckAt: new Date(), lastError: msg.slice(0, 500) }, update: { lastCheckAt: new Date(), lastError: msg.slice(0, 500), ...(kind !== "TEST" ? { status: "ERROR", sessionData: null } : {}) } });
    await logIntegration({ integration: "BTGT", operation: kind.toLowerCase(), level: "ERROR", message: msg, durationMs: Date.now() - started, httpStatus: e instanceof BtgtHttpError ? e.status : null });
    await audit(actorId, `BTGT_${kind}`, "INTEGRATION", "BTGT", { ok: false });
    if (!(e instanceof Error) || e.constructor === Error) console.error("[btgt-connect]", e instanceof Error ? e.message : e);
    throw new DomainError(msg);
  }
}

export async function btgtTestAction(_: ActionState): Promise<ActionState> {
  return run(async () => connect((await requireBtgt("btgt.manage")).id, "TEST"), P);
}

export async function btgtConnectAction(_: ActionState): Promise<ActionState> {
  return run(async () => connect((await requireBtgt("btgt.manage")).id, "CONNECT"), P);
}

export async function btgtReconnectAction(_: ActionState): Promise<ActionState> {
  return run(async () => connect((await requireBtgt("btgt.manage")).id, "RECONNECT"), P);
}

export async function btgtDisconnectAction(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    await clearSession("DISCONNECTED");
    await setSetting("btgt.autoEnabled", "false", a.id);
    await audit(a.id, "BTGT_DISCONNECT", "INTEGRATION", "BTGT");
    return "BTGT холболтыг салгалаа. Автомат таталт унтарсан.";
  }, P);
}

export async function btgtSaveSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const auto = fd.get("autoEnabled") === "on";
    const clamp = (v: string, min: number, max: number, d: number) => {
      const n = parseInt(v, 10);
      return String(Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d);
    };
    const mode = str(fd, "classificationMode");
    if (!isClassificationMode(mode)) throw new DomainError("Ангиллын горим буруу.");
    if (auto && !btgtEnv().syncEnabled) throw new DomainError("Серверт BTGT_SYNC_ENABLED=true биш тул автомат таталт асаах боломжгүй.");
    await setSetting("btgt.autoEnabled", auto ? "true" : "false", a.id);
    await setSetting("btgt.intervalMinutes", clamp(str(fd, "intervalMinutes"), 15, 1440, 60), a.id);
    await setSetting("btgt.overlapDays", clamp(str(fd, "overlapDays"), 0, 7, 2), a.id);
    await setSetting("btgt.classificationMode", mode, a.id);
    await audit(a.id, "BTGT_SETTINGS", "SETTING", "btgt", { auto, mode });
    return "Тохиргоог хадгаллаа.";
  }, P);
}

// ------------------------------------------------------------------ sync jobs

export async function btgtStartSyncAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.sync");
    try {
      const job = await createSyncJob({ from: str(fd, "from"), to: str(fd, "to"), mode: "MANUAL", actorId: a.id });
      await audit(a.id, "BTGT_SYNC_CREATE", "BTGT_SYNC", job.id, { from: job.dateFrom, to: job.dateTo });
      return btgtEnv().syncEnabled ? "Таталтын ажил үүслээ. Cron (эсвэл «Нэг багц ажиллуулах») үргэлжлүүлэн татна." : "Ажил үүслээ, гэхдээ серверт BTGT_SYNC_ENABLED=false тул татахгүй.";
    } catch (e) {
      if (e instanceof SyncError) throw new DomainError(e.message);
      throw e;
    }
  }, P);
}

export async function btgtRunBatchAction(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.sync");
    const r = await runSyncBatch();
    await audit(a.id, "BTGT_SYNC_BATCH", "BTGT_SYNC", r.jobId ?? null, { status: r.status, processed: r.processed, requests: r.requests });
    if (r.status === "DISABLED") throw new DomainError("Серверт BTGT_SYNC_ENABLED=false байна.");
    if (r.status === "STOPPED" && r.jobStatus === "RUNNING") throw new DomainError(r.message);
    return r.message;
  }, P);
}

export async function btgtCancelSyncAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.sync");
    const id = str(fd, "jobId");
    // A running batch sees the flag and stops; otherwise cancel directly.
    await prisma.btgtSyncJob.updateMany({ where: { id, status: { in: ["PENDING", "RUNNING"] } }, data: { cancelRequested: true } });
    try {
      await cancelSyncJob(id);
    } catch (e) {
      if (e instanceof SyncError) throw new DomainError(e.message);
      throw e;
    }
    await audit(a.id, "BTGT_SYNC_CANCEL", "BTGT_SYNC", id);
    return "Таталтыг цуцаллаа.";
  }, P);
}

export async function btgtRetrySyncAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.sync");
    const id = str(fd, "jobId");
    try {
      const n = await retryFailedTasks(id);
      await audit(a.id, "BTGT_SYNC_RETRY", "BTGT_SYNC", id, { tasks: n });
      return `${n} алдаатай ажлыг дахин дараалалд орууллаа.`;
    } catch (e) {
      if (e instanceof SyncError) throw new DomainError(e.message);
      throw e;
    }
  }, P);
}

/** Read-only progress for polling. */
export async function btgtJobProgressAction(jobId: string): Promise<JobProgress | null> {
  try {
    await requireBtgt("btgt.view", false);
    if (typeof jobId !== "string" || jobId.length > 64) return null;
    return await jobProgress(jobId);
  } catch (e) {
    unstable_rethrow(e);
    if (!(e instanceof AccessError)) console.error("[btgt-progress]", e instanceof Error ? e.message : e);
    return null;
  }
}

// ------------------------------------------------------------------ sales organisation

const cleanName = (v: string, max = 120) => v.replace(/\s+/g, " ").trim().slice(0, max);

export async function btgtCreateChannelAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const name = cleanName(str(fd, "name"));
    if (name.length < 2) throw new DomainError("Сувгийн нэрийг оруулна уу.");
    try {
      const c = await prisma.btgtSalesChannel.create({ data: { name, code: `C-${Date.now().toString(36).toUpperCase()}`, sortOrder: 100 } });
      await audit(a.id, "BTGT_CHANNEL_CREATE", "BTGT_CHANNEL", c.id, { name });
    } catch (e) {
      if (isUniqueViolation(e)) throw new DomainError("Ийм нэртэй суваг бий.");
      throw e;
    }
    return "Суваг нэмлээ.";
  }, P);
}

export async function btgtRenameChannelAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const id = str(fd, "id");
    const name = cleanName(str(fd, "name"));
    if (name.length < 2) throw new DomainError("Сувгийн нэрийг оруулна уу.");
    try {
      await prisma.btgtSalesChannel.update({ where: { id }, data: { name } });
    } catch (e) {
      if (isUniqueViolation(e)) throw new DomainError("Ийм нэртэй суваг бий.");
      throw e;
    }
    await audit(a.id, "BTGT_CHANNEL_RENAME", "BTGT_CHANNEL", id, { name });
    return "Хадгаллаа.";
  }, P);
}

export async function btgtDeleteChannelAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const id = str(fd, "id");
    const c = await prisma.btgtSalesChannel.findUnique({ where: { id }, include: { _count: { select: { employeeAssignments: true, customerAssignments: true } } } });
    if (!c) throw new DomainError("Суваг олдсонгүй.");
    if (c.isSystem) throw new DomainError("«Ангилаагүй» сувгийг устгах боломжгүй.");
    if (c._count.employeeAssignments || c._count.customerAssignments) throw new DomainError("Хуваарилалттай сувгийг устгахгүй. Эхлээд хуваарилалтуудыг өөрчилнө үү.");
    await prisma.btgtSalesChannel.delete({ where: { id } });
    await audit(a.id, "BTGT_CHANNEL_DELETE", "BTGT_CHANNEL", id, { name: c.name });
    return "Сувгийг устгалаа.";
  }, P);
}

export async function btgtCreateDepartmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const name = cleanName(str(fd, "name"));
    if (name.length < 2) throw new DomainError("Хэлтсийн нэрийг оруулна уу.");
    try {
      const d = await prisma.btgtSalesDepartment.create({ data: { name } });
      await audit(a.id, "BTGT_DEPARTMENT_CREATE", "BTGT_DEPARTMENT", d.id, { name });
    } catch (e) {
      if (isUniqueViolation(e)) throw new DomainError("Ийм нэртэй хэлтэс бий.");
      throw e;
    }
    return "Хэлтэс нэмлээ.";
  }, P);
}

export async function btgtToggleDepartmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const id = str(fd, "id");
    const d = await prisma.btgtSalesDepartment.findUnique({ where: { id } });
    if (!d) throw new DomainError("Хэлтэс олдсонгүй.");
    await prisma.btgtSalesDepartment.update({ where: { id }, data: { isActive: !d.isActive } });
    await audit(a.id, "BTGT_DEPARTMENT_TOGGLE", "BTGT_DEPARTMENT", id, { isActive: !d.isActive });
    return d.isActive ? "Хэлтсийг идэвхгүй болголоо." : "Хэлтсийг идэвхжүүллээ.";
  }, P);
}

function period(fd: FormData) {
  const startDate = str(fd, "startDate");
  const endDate = str(fd, "endDate") || null;
  if (!DAY_RE.test(startDate)) throw new DomainError("Эхлэх огноог оруулна уу.");
  if (endDate && (!DAY_RE.test(endDate) || endDate < startDate)) throw new DomainError("Дуусах огноо эхлэх огнооноос өмнө байна.");
  return { startDate, endDate };
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);

/**
 * A new period closes the previous OPEN period of the same person/customer the
 * day before it starts. Periods that start on/after the new start date must be
 * edited first (history is never silently rewritten).
 */
async function closePrevious(kind: "employee" | "customer", entityId: string, startDate: string) {
  const rows =
    kind === "employee"
      ? await prisma.btgtEmployeeAssignment.findMany({ where: { btgtEmployeeId: entityId } })
      : await prisma.btgtCustomerAssignment.findMany({ where: { customerId: entityId } });
  if (rows.some((r) => r.startDate >= startDate)) throw new DomainError("Энэ огноо буюу түүнээс хойш эхэлсэн хуваарилалт бий. Эхлээд түүнийг устгана уу.");
  const overlapping = rows.filter((r) => !r.endDate || r.endDate >= startDate);
  for (const r of overlapping) {
    if (kind === "employee") await prisma.btgtEmployeeAssignment.update({ where: { id: r.id }, data: { endDate: dayBefore(startDate) } });
    else await prisma.btgtCustomerAssignment.update({ where: { id: r.id }, data: { endDate: dayBefore(startDate) } });
  }
}

/** Assign one or several representatives to a channel and/or department for a period. */
export async function btgtAssignEmployeesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const ids = fd.getAll("btgtEmployeeId").map(String).filter(Boolean).slice(0, 200);
    const channelId = str(fd, "channelId") || null;
    const departmentId = str(fd, "departmentId") || null;
    if (!ids.length) throw new DomainError("Худалдааны төлөөлөгч сонгоно уу.");
    if (!channelId && !departmentId) throw new DomainError("Суваг эсвэл хэлтэс сонгоно уу.");
    const { startDate, endDate } = period(fd);
    if (channelId && !(await prisma.btgtSalesChannel.findUnique({ where: { id: channelId } }))) throw new DomainError("Суваг олдсонгүй.");
    if (departmentId && !(await prisma.btgtSalesDepartment.findUnique({ where: { id: departmentId } }))) throw new DomainError("Хэлтэс олдсонгүй.");
    const found = await prisma.btgtEmployee.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new DomainError("Сонгосон хүн олдсонгүй.");
    for (const id of ids) {
      await closePrevious("employee", id, startDate);
      await prisma.btgtEmployeeAssignment.create({ data: { btgtEmployeeId: id, channelId, departmentId, startDate, endDate, createdById: a.id } });
      await reclassifyOrders({ btgtEmployeeId: id });
    }
    await audit(a.id, "BTGT_EMPLOYEE_ASSIGN", "BTGT_EMPLOYEE", ids.length === 1 ? ids[0] : null, { count: ids.length, channelId, departmentId, startDate, endDate });
    return `${ids.length} төлөөлөгчийг хуваариллаа.`;
  }, P);
}

export async function btgtDeleteEmployeeAssignmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const row = await prisma.btgtEmployeeAssignment.findUnique({ where: { id: str(fd, "id") } });
    if (!row) throw new DomainError("Хуваарилалт олдсонгүй.");
    await prisma.btgtEmployeeAssignment.delete({ where: { id: row.id } });
    await reclassifyOrders({ btgtEmployeeId: row.btgtEmployeeId });
    await audit(a.id, "BTGT_EMPLOYEE_UNASSIGN", "BTGT_EMPLOYEE", row.btgtEmployeeId, { startDate: row.startDate, endDate: row.endDate });
    return "Хуваарилалтыг устгалаа.";
  }, P);
}

/** Link a BTGT person to an internal employee (verified by the administrator) or remove the link. */
export async function btgtMapEmployeeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const id = str(fd, "btgtEmployeeId");
    const employeeId = str(fd, "employeeId") || null;
    if (employeeId && !(await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true } }))) throw new DomainError("Ажилтан олдсонгүй.");
    await prisma.btgtEmployee.update({ where: { id }, data: { employeeId } });
    await audit(a.id, "BTGT_EMPLOYEE_MAP", "BTGT_EMPLOYEE", id, { employeeId });
    return employeeId ? "Ажилтантай холболоо." : "Холбоосыг арилгалаа.";
  }, P);
}

/** Assign one or several customers to their verified channel for a period. */
export async function btgtAssignCustomersAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const ids = fd.getAll("customerId").map(String).filter(Boolean).slice(0, 500);
    const channelId = str(fd, "channelId");
    if (!ids.length) throw new DomainError("Харилцагч сонгоно уу.");
    if (!channelId || !(await prisma.btgtSalesChannel.findUnique({ where: { id: channelId } }))) throw new DomainError("Суваг сонгоно уу.");
    const { startDate, endDate } = period(fd);
    const found = await prisma.btgtCustomer.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new DomainError("Сонгосон харилцагч олдсонгүй.");
    for (const id of ids) {
      await closePrevious("customer", id, startDate);
      await prisma.btgtCustomerAssignment.create({ data: { customerId: id, channelId, startDate, endDate, createdById: a.id } });
      await reclassifyOrders({ customerId: id });
    }
    await audit(a.id, "BTGT_CUSTOMER_ASSIGN", "BTGT_CUSTOMER", ids.length === 1 ? ids[0] : null, { count: ids.length, channelId, startDate, endDate });
    return `${ids.length} харилцагчийг хуваариллаа.`;
  }, P);
}

export async function btgtDeleteCustomerAssignmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const row = await prisma.btgtCustomerAssignment.findUnique({ where: { id: str(fd, "id") } });
    if (!row) throw new DomainError("Хуваарилалт олдсонгүй.");
    await prisma.btgtCustomerAssignment.delete({ where: { id: row.id } });
    await reclassifyOrders({ customerId: row.customerId });
    await audit(a.id, "BTGT_CUSTOMER_UNASSIGN", "BTGT_CUSTOMER", row.customerId, { startDate: row.startDate, endDate: row.endDate });
    return "Хуваарилалтыг устгалаа.";
  }, P);
}

export async function btgtSetBrandAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await requireBtgt("btgt.manage");
    const id = str(fd, "productId");
    const brand = cleanName(str(fd, "brand")) || null;
    await prisma.btgtProduct.update({ where: { id }, data: { brand } });
    await audit(a.id, "BTGT_PRODUCT_BRAND", "BTGT_PRODUCT", id, { brand });
    return "Брэндийг хадгаллаа.";
  }, P);
}
