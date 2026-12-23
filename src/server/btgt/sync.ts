// BTGT synchronisation: a database-backed job queue processed in short,
// cron-compatible batches (no persistent worker, no Redis).
//
//   createSyncJob   -> one job + one SHIPMENT_LIST task per ≤7-day window
//   runSyncBatch    -> under the "btgt-sync" lock, at most BTGT_SYNC_BATCH_SIZE
//                      upstream requests:
//                        SHIPMENT_LIST   -> upsert shipments, queue SHIPMENT_DETAIL
//                        SHIPMENT_DETAIL -> upsert orders,    queue INVOICE
//                        INVOICE         -> canonical lines (transaction)
//
// The "Sync" button only creates the job; cron (`npm run jobs:run` or
// `npm run btgt:sync`) does the work. Rate limits (429/503 + Retry-After)
// defer the whole job; failed tasks are retried with backoff and then marked
// FAILED (the job ends PARTIAL, never COMPLETED). Interrupted tasks (crash,
// timeout) are picked up again after their lease expires.
import { prisma } from "@/server/db";
import { withLock } from "@/server/locks";
import { logIntegration } from "@/server/integration-log";
import { getSettings, intSetting } from "@/server/settings";
import { ubDayKey } from "@/lib/format";
import { btgtEnv } from "@/server/btgt/config";
import { BtgtClient, BtgtConfigError, BtgtLoginError, clearSession, type BtgtSource } from "@/server/btgt/client";
import { BtgtHttpError, BtgtRateLimitError, BtgtSessionExpiredError } from "@/server/btgt/http";
import { BtgtParseError, parseInvoice, parseShipmentList, parseShipmentOrders } from "@/server/btgt/parse";
import { BtgtUrlError } from "@/server/btgt/urls";
import { saveInvoice, upsertShipmentOrders, upsertShipments } from "@/server/btgt/store";

export const SYNC_LOCK = "btgt-sync";
export const ACTIVE_STATUSES = ["PENDING", "RUNNING"] as const;
export const MAX_ATTEMPTS = 3;
export const WINDOW_DAYS = 7;
const TASK_LEASE_MS = 10 * 60_000;
const KIND_ORDER = ["SHIPMENT_LIST", "SHIPMENT_DETAIL", "INVOICE"] as const;
type TaskKind = (typeof KIND_ORDER)[number];

export class SyncError extends Error {}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => new Date(dayMs(d) + n * 86400_000).toISOString().slice(0, 10);

/** Split [from, to] into consecutive windows of at most `size` days. */
export function dateWindows(from: string, to: string, size = WINDOW_DAYS): [string, string][] {
  const out: [string, string][] = [];
  for (let start = from; start <= to; start = addDays(start, size)) {
    const end = addDays(start, size - 1);
    out.push([start, end < to ? end : to]);
  }
  return out;
}

export function validateRange(from: string, to: string, today = ubDayKey(new Date())): string | null {
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || Number.isNaN(dayMs(from)) || Number.isNaN(dayMs(to))) return "Огноог YYYY-MM-DD хэлбэрээр оруулна уу.";
  if (addDays(from, 0) !== from || addDays(to, 0) !== to) return "Огноо буруу байна.";
  if (from > to) return "Эхлэх огноо дуусах огнооноос хойш байна.";
  if (to > today) return "Ирээдүйн огноо сонгох боломжгүй.";
  return null;
}

/** Create a job (returns immediately). Only one active job at a time. */
export async function createSyncJob(opts: { from: string; to: string; mode?: "MANUAL" | "AUTO"; actorId?: string | null; now?: Date }) {
  const problem = validateRange(opts.from, opts.to, ubDayKey(opts.now ?? new Date()));
  if (problem) throw new SyncError(problem);
  const active = await prisma.btgtSyncJob.findFirst({ where: { status: { in: [...ACTIVE_STATUSES] } }, select: { id: true } });
  if (active) throw new SyncError("Өөр таталт явагдаж байна. Дуусах эсвэл цуцлахыг хүлээнэ үү.");
  return prisma.$transaction(async (tx) => {
    const job = await tx.btgtSyncJob.create({ data: { mode: opts.mode ?? "MANUAL", dateFrom: opts.from, dateTo: opts.to, createdById: opts.actorId ?? null } });
    const windows = dateWindows(opts.from, opts.to);
    for (let i = 0; i < windows.length; i += 500) {
      await tx.btgtSyncTask.createMany({ data: windows.slice(i, i + 500).map(([a, b]) => ({ jobId: job.id, kind: "SHIPMENT_LIST", refId: `${a}..${b}`, nextAttemptAt: new Date() })) });
    }
    return job;
  });
}

export async function cancelSyncJob(jobId: string) {
  const job = await prisma.btgtSyncJob.findUnique({ where: { id: jobId } });
  if (!job || !ACTIVE_STATUSES.includes(job.status as (typeof ACTIVE_STATUSES)[number])) throw new SyncError("Цуцлах боломжтой таталт олдсонгүй.");
  await finishCancelled(jobId);
}

async function finishCancelled(jobId: string) {
  await prisma.$transaction([
    prisma.btgtSyncTask.updateMany({ where: { jobId, status: { in: ["PENDING", "RUNNING"] } }, data: { status: "CANCELLED" } }),
    prisma.btgtSyncJob.update({ where: { id: jobId }, data: { status: "CANCELLED", cancelRequested: true, stage: "DONE", finishedAt: new Date() } }),
  ]);
}

/** Put FAILED tasks of a finished job back in the queue. */
export async function retryFailedTasks(jobId: string) {
  const active = await prisma.btgtSyncJob.findFirst({ where: { status: { in: [...ACTIVE_STATUSES] }, NOT: { id: jobId } }, select: { id: true } });
  if (active) throw new SyncError("Өөр таталт явагдаж байна.");
  const failed = await prisma.btgtSyncTask.count({ where: { jobId, status: "FAILED" } });
  if (!failed) throw new SyncError("Дахин оролдох алдаатай ажил алга.");
  await prisma.$transaction([
    prisma.btgtSyncTask.updateMany({ where: { jobId, status: "FAILED" }, data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null } }),
    prisma.btgtSyncJob.update({ where: { id: jobId }, data: { status: "RUNNING", finishedAt: null, ordersFailed: 0, lastError: null } }),
  ]);
  return failed;
}

export type BatchResult = {
  status: "IDLE" | "LOCKED" | "PROCESSED" | "DEFERRED" | "STOPPED";
  jobId?: string;
  jobStatus?: string;
  processed: number;
  requests: number;
  message: string;
};

// Only the long-lived local scheduler follows batches. Release the sync lock
// between batches so cancel, retry and unrelated scheduler steps remain responsive.
export async function continueActiveSync(first: BatchResult, next = () => runSyncBatch(), delayMs = btgtEnv().delayMs) {
  let result = first;
  while (result.jobId === first.jobId && result.status === "PROCESSED" && result.jobStatus === "RUNNING" && result.processed > 0) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    result = await next();
  }
}

function backoffMs(attempts: number) {
  return 60_000 * 4 ** Math.max(0, attempts - 1); // 1 min, 4 min, 16 min
}

function short(e: unknown): string {
  if (e instanceof BtgtParseError || e instanceof BtgtHttpError || e instanceof BtgtUrlError || e instanceof BtgtSessionExpiredError || e instanceof BtgtLoginError || e instanceof BtgtConfigError) return e.message.slice(0, 300);
  return "Тодорхойгүй алдаа";
}

/**
 * Process one batch of the active job. `source` is injectable (tests);
 * by default a real BtgtClient with the encrypted session is used.
 */
export async function runSyncBatch(opts: { source?: BtgtSource; maxRequests?: number; now?: Date } = {}): Promise<BatchResult> {
  const env = btgtEnv();
  const r = await withLock(SYNC_LOCK, 15 * 60_000, () => runLocked(opts, env.batchSize));
  return r ?? { status: "LOCKED", processed: 0, requests: 0, message: "Өөр багц ажиллаж байна" };
}

async function runLocked(opts: { source?: BtgtSource; maxRequests?: number; now?: Date }, batchSize: number): Promise<BatchResult> {
  const now = opts.now ?? new Date();
  const job = await prisma.btgtSyncJob.findFirst({ where: { status: { in: [...ACTIVE_STATUSES] } }, orderBy: { createdAt: "asc" } });
  if (!job) return { status: "IDLE", processed: 0, requests: 0, message: "Хүлээгдэж буй таталт алга" };
  if (job.cancelRequested) {
    await finishCancelled(job.id);
    return { status: "STOPPED", jobId: job.id, jobStatus: "CANCELLED", processed: 0, requests: 0, message: "Цуцлагдсан" };
  }
  if (job.status === "PENDING") await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { status: "RUNNING", startedAt: now } });
  // Resume tasks interrupted by a crash/timeout (lease expired).
  await prisma.btgtSyncTask.updateMany({ where: { jobId: job.id, status: "RUNNING", startedAt: { lt: new Date(Date.now() - TASK_LEASE_MS) } }, data: { status: "PENDING" } });

  if (!opts.source) {
    // Real upstream access only after an administrator connected successfully. After a login
    // failure we do NOT keep retrying the password (account lockout risk) until "Дахин холбох".
    const conn = await prisma.btgtConnection.findUnique({ where: { id: "default" }, select: { status: true } });
    if (conn?.status !== "CONNECTED") {
      return { status: "STOPPED", jobId: job.id, jobStatus: "RUNNING", processed: 0, requests: 0, message: conn?.status === "ERROR" ? "BTGT холболт алдаатай: «Дахин холбох» дарна уу" : "BTGT холбогдоогүй: «Холбох» дарна уу" };
    }
  }
  const source = opts.source ?? new BtgtClient();
  const maxRequests = opts.maxRequests ?? batchSize;
  const startRequests = source.requests;
  let processed = 0;
  let stop: BatchResult["status"] | null = null;
  let stopMessage = "";

  while (source.requests - startRequests < maxRequests) {
    const task = await nextTask(job.id);
    if (!task) break;
    // Cancellation requested from the UI while this batch runs.
    const fresh = await prisma.btgtSyncJob.findUnique({ where: { id: job.id }, select: { cancelRequested: true } });
    if (fresh?.cancelRequested) {
      await finishCancelled(job.id);
      return { status: "STOPPED", jobId: job.id, jobStatus: "CANCELLED", processed, requests: source.requests - startRequests, message: "Цуцлагдсан" };
    }
    await prisma.btgtSyncTask.update({ where: { id: task.id }, data: { status: "RUNNING", startedAt: new Date(), attempts: { increment: 1 } } });
    await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { stage: task.kind === "SHIPMENT_LIST" ? "SHIPMENTS" : task.kind === "SHIPMENT_DETAIL" ? "ORDERS" : "INVOICES" } });
    try {
      await processTask(job, task, source);
      await prisma.btgtSyncTask.update({ where: { id: task.id }, data: { status: "DONE", lastError: null } });
      processed++;
    } catch (e) {
      if (e instanceof BtgtRateLimitError) {
        // Defer everything that is due: never hammer a rate-limited server.
        const until = new Date(Date.now() + e.retryAfterMs);
        await prisma.btgtSyncTask.update({ where: { id: task.id }, data: { status: "PENDING", attempts: { decrement: 1 }, nextAttemptAt: until, lastError: e.message } });
        await prisma.btgtSyncTask.updateMany({ where: { jobId: job.id, status: "PENDING", nextAttemptAt: { lt: until } }, data: { nextAttemptAt: until } });
        stop = "DEFERRED";
        stopMessage = `Хязгаарт хүрсэн, ${Math.ceil(e.retryAfterMs / 1000)} секундын дараа үргэлжилнэ`;
        await logIntegration({ integration: "BTGT", operation: task.kind, level: "WARN", message: stopMessage, httpStatus: e.status });
        break;
      }
      if (e instanceof BtgtConfigError || e instanceof BtgtLoginError || e instanceof BtgtSessionExpiredError) {
        // Authentication problems stop the batch; the task is retried after the admin fixes the connection.
        await prisma.btgtSyncTask.update({ where: { id: task.id }, data: { status: "PENDING", attempts: { decrement: 1 }, nextAttemptAt: new Date(Date.now() + 5 * 60_000), lastError: short(e) } });
        await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { lastError: short(e) } });
        await clearSession("ERROR", short(e));
        stop = "STOPPED";
        stopMessage = short(e);
        await logIntegration({ integration: "BTGT", operation: "login", level: "ERROR", message: short(e) });
        break;
      }
      const attempts = task.attempts + 1;
      const final = attempts >= MAX_ATTEMPTS || e instanceof BtgtParseError || e instanceof BtgtUrlError || (e instanceof BtgtHttpError && !e.retryable);
      await prisma.btgtSyncTask.update({
        where: { id: task.id },
        data: final ? { status: "FAILED", lastError: short(e) } : { status: "PENDING", nextAttemptAt: new Date(Date.now() + backoffMs(attempts)), lastError: short(e) },
      });
      if (final) await markFailed(job.id, task);
      await logIntegration({ integration: "BTGT", operation: task.kind, level: final ? "ERROR" : "WARN", message: short(e), httpStatus: e instanceof BtgtHttpError ? e.status : null, details: { taskId: task.id, attempts } });
      if (!(e instanceof BtgtParseError || e instanceof BtgtHttpError || e instanceof BtgtUrlError)) console.error("[btgt-sync] Unexpected sync failure");
    }
  }

  const requests = source.requests - startRequests;
  await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { requests: { increment: requests } } });
  const jobStatus = await finishIfDone(job.id, now);
  return {
    status: stop ?? "PROCESSED",
    jobId: job.id,
    jobStatus,
    processed,
    requests,
    message: stopMessage || (jobStatus === "RUNNING" ? `${processed} ажил гүйцэтгэлээ, үргэлжилнэ` : `Таталт дууслаа: ${jobStatus}`),
  };
}

/** Due tasks by real time (deferrals and leases are real-time too), lists first, then details, then invoices. */
async function nextTask(jobId: string) {
  for (const kind of KIND_ORDER) {
    const t = await prisma.btgtSyncTask.findFirst({ where: { jobId, kind, status: "PENDING", nextAttemptAt: { lte: new Date(Date.now() + 1000) /* 1 s tolerance for DB/app clock skew */ } }, orderBy: { createdAt: "asc" } });
    if (t) return t;
  }
  return null;
}

type Job = { id: string; mode: string };
type Task = { id: string; kind: string; refId: string; attempts: number };

async function processTask(job: Job, task: Task, source: BtgtSource) {
  const kind = task.kind as TaskKind;
  if (kind === "SHIPMENT_LIST") {
    const [from, to] = task.refId.split("..");
    const shipments = await upsertShipments(parseShipmentList(await source.shipmentList(from, to)));
    // AUTO (incremental) jobs skip shipments that are locked and already complete: they no longer change.
    const todo = shipments.filter((s) => s.detailPath && !(job.mode === "AUTO" && s.locked && s.detailStatus === "DONE"));
    const inserted = await prisma.btgtSyncTask.createMany({ data: todo.map((s) => ({ jobId: job.id, kind: "SHIPMENT_DETAIL", refId: s.id, nextAttemptAt: new Date() })), skipDuplicates: true });
    await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { shipmentsTotal: { increment: inserted.count } } });
    return;
  }
  if (kind === "SHIPMENT_DETAIL") {
    const shipment = await prisma.btgtShipment.findUnique({ where: { id: task.refId } });
    if (!shipment?.detailPath) return;
    const orders = await upsertShipmentOrders(shipment.id, parseShipmentOrders(await source.page(shipment.detailPath)), shipment.shipDate);
    const todo = orders.filter((o) => o.viewPath);
    const inserted = await prisma.btgtSyncTask.createMany({ data: todo.map((o) => ({ jobId: job.id, kind: "INVOICE", refId: o.id, nextAttemptAt: new Date() })), skipDuplicates: true });
    await prisma.btgtShipment.update({ where: { id: shipment.id }, data: { detailStatus: "DONE" } });
    await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { shipmentsDone: { increment: 1 }, ordersFound: { increment: inserted.count } } });
    return;
  }
  const order = await prisma.btgtOrder.findUnique({ where: { id: task.refId }, select: { id: true, viewPath: true } });
  if (!order?.viewPath) return;
  await saveInvoice(order.id, parseInvoice(await source.page(order.viewPath)));
  await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { ordersDone: { increment: 1 } } });
}

async function markFailed(jobId: string, task: Task) {
  if (task.kind === "INVOICE") {
    await prisma.btgtOrder.updateMany({ where: { id: task.refId }, data: { detailStatus: "FAILED" } });
    await prisma.btgtSyncJob.update({ where: { id: jobId }, data: { ordersFailed: { increment: 1 } } });
  } else if (task.kind === "SHIPMENT_DETAIL") {
    await prisma.btgtShipment.updateMany({ where: { id: task.refId }, data: { detailStatus: "FAILED" } });
  }
}

/** COMPLETED only when every task is DONE; any FAILED task makes the job PARTIAL. */
async function finishIfDone(jobId: string, now: Date): Promise<string> {
  const open = await prisma.btgtSyncTask.count({ where: { jobId, status: { in: ["PENDING", "RUNNING"] } } });
  if (open) return "RUNNING";
  const [failed, done] = await Promise.all([prisma.btgtSyncTask.count({ where: { jobId, status: "FAILED" } }), prisma.btgtSyncTask.count({ where: { jobId, status: "DONE" } })]);
  const status = failed === 0 ? "COMPLETED" : done === 0 ? "FAILED" : "PARTIAL";
  const job = await prisma.btgtSyncJob.update({ where: { id: jobId }, data: { status, stage: "DONE", finishedAt: now } });
  if (status === "COMPLETED") {
    const conn = await prisma.btgtConnection.findUnique({ where: { id: "default" } });
    // Advance the incremental watermark only over a contiguous, fully synchronised range.
    const through = conn?.syncedThrough;
    const contiguous = !through || job.dateFrom <= addDays(through, 1);
    const data = { lastSyncAt: now, ...(contiguous && (!through || job.dateTo > through) ? { syncedThrough: job.dateTo } : {}) };
    await prisma.btgtConnection.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
  }
  await logIntegration({ integration: "BTGT", operation: "sync", level: status === "COMPLETED" ? "INFO" : "WARN", message: `Таталт дууслаа: ${status}`, details: { jobId, failed, done } });
  return status;
}

/**
 * Called by the scheduler: create an automatic incremental job when due
 * (setting btgt.autoEnabled), then run one batch of
 * whatever job is active. Never backfills history on its own: at most the
 * last 7 days are read automatically.
 */
export async function scheduledBtgtSync(now = new Date(), opts: { dryRun?: boolean; continuous?: boolean } = {}) {
  const s = await getSettings();
  const active = await prisma.btgtSyncJob.findFirst({ where: { status: { in: [...ACTIVE_STATUSES] } }, select: { id: true } });
  let created: string | null = null;
  if (!active && s["btgt.autoEnabled"] === "true") {
    const interval = intSetting(s["btgt.intervalMinutes"], 60, 15, 1440) * 60_000;
    const last = await prisma.btgtSyncJob.findFirst({ where: { mode: "AUTO" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (!last || now.getTime() - last.createdAt.getTime() >= interval) {
      const today = ubDayKey(now);
      const conn = await prisma.btgtConnection.findUnique({ where: { id: "default" }, select: { syncedThrough: true, status: true } });
      if (conn?.status === "CONNECTED") {
        const overlap = intSetting(s["btgt.overlapDays"], 2, 0, 7);
        const floor = addDays(today, -(WINDOW_DAYS - 1));
        const fromWatermark = conn?.syncedThrough ? addDays(conn.syncedThrough, -overlap) : addDays(today, -overlap);
        const from = fromWatermark < floor ? floor : fromWatermark > today ? today : fromWatermark;
        if (opts.dryRun) return { wouldCreate: { from, to: today } };
        created = (await createSyncJob({ from, to: today, mode: "AUTO", now })).id;
      }
    }
  }
  if (opts.dryRun) return { active: Boolean(active), wouldRunBatch: Boolean(active) };
  if (!active && !created) return { skipped: "Хүлээгдэж буй таталт алга" };
  const r = await runSyncBatch({ now });
  if (opts.continuous) {
    void continueActiveSync(r).catch(() => console.error("[btgt] Таталт дараагийн хуваариар үргэлжилнэ."));
  }
  return { created, ...r };
}

/** Progress numbers for the UI (safe to poll). */
export async function jobProgress(jobId: string) {
  const job = await prisma.btgtSyncJob.findUnique({ where: { id: jobId } });
  if (!job) return null;
  const counts = await prisma.btgtSyncTask.groupBy({ by: ["status"], where: { jobId }, _count: { _all: true } });
  const c = Object.fromEntries(counts.map((x) => [x.status, x._count._all])) as Record<string, number>;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  const finished = (c.DONE ?? 0) + (c.FAILED ?? 0) + (c.CANCELLED ?? 0);
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    mode: job.mode,
    dateFrom: job.dateFrom,
    dateTo: job.dateTo,
    shipmentsTotal: job.shipmentsTotal,
    shipmentsDone: job.shipmentsDone,
    ordersFound: job.ordersFound,
    ordersDone: job.ordersDone,
    ordersFailed: job.ordersFailed,
    remaining: (c.PENDING ?? 0) + (c.RUNNING ?? 0),
    failedTasks: c.FAILED ?? 0,
    percent: total ? Math.floor((finished / total) * 100) : 0,
    lastError: job.lastError,
    updatedAt: job.updatedAt.toISOString(),
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}

export type JobProgress = NonNullable<Awaited<ReturnType<typeof jobProgress>>>;
