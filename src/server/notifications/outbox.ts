// Durable Timely notification outbox.
//
// enqueue() writes rows in the SAME database transaction as the business
// change (transactional outbox), so a notification exists if and only if the
// change was committed. dispatchNotifications() later delivers them:
//   * rows with identical title/body are sent as ONE request (many workerIds),
//     which also saves the company's daily quota;
//   * every batch has a stable Idempotency-Key, so retries never duplicate;
//   * HTTP 400/422 are permanent; 401/403 pause the queue until an admin fixes
//     the key; 409 waits; 429 waits for Retry-After; 5xx/network back off.
// Timely accepting a request does NOT mean the employee has read it.
import crypto from "crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { logIntegration } from "@/server/integration-log";
import { getAllowlist, getSettings, setSetting } from "@/server/settings";
import { notificationsLive, timelySend } from "@/server/timely/service";
import { NOTIFICATION_TEMPLATES, type NotificationEvent } from "@/server/notifications/templates";
import type { SendResult } from "@/server/timely/client";
import { withLock } from "@/server/locks";
import { getRules, isRuleEvent, ruleText } from "@/server/notifications/rules";
import { dispatchWebPush, type PushReport } from "@/server/push/webpush";
import { linkFor, safeAppPath, type Channel } from "@/lib/notify-links";

type Db = Prisma.TransactionClient | PrismaClient;

export const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];
const LOCK_MS = 2 * 60_000;
const MAX_REQUESTS_PER_MINUTE = 15; // documented limit is 20/min per key
const BATCH_MAX = 1000; // documented: 1–1000 values per list

export type EnqueueItem = {
  /** Template key (task/request events) or a free event type with explicit title/body. */
  event: NotificationEvent | "MANUAL" | "SCHEDULED" | "ATTENDANCE_CHECK_IN" | "ATTENDANCE_CHECK_OUT" | "TIMELY_REQUEST_NEW";
  employeeId: string;
  dedupeKey: string;
  entityType?: string;
  entityId?: string;
  source?: "AUTOMATION" | "MANUAL" | "SCHEDULED" | "SYSTEM" | "TEST";
  createdById?: string | null;
  /** Override the template text (manual, scheduled and automation notifications). */
  title?: string;
  body?: string;
  /** Groups the rows of one logical send for history; defaults to one id per enqueue() call. */
  batchId?: string;
  scheduleId?: string | null;
  automationKey?: string | null;
  scheduledFor?: Date | null;
  /**
   * Delivery channel. Omitted for business events: the admin's event rule
   * decides (default TIMELY = previous behaviour); a disabled rule sends nothing.
   */
  channel?: Channel;
  /** In-app destination (validated). Default: derived from entityType/entityId. */
  link?: string | null;
  /** Inbox category; defaults to the event type. */
  category?: string;
};

/** Suffix of the WEB_PUSH outbox row's dedupe key (the TIMELY row keeps the plain key). */
export const PUSH_KEY_SUFFIX = "#push";

export const TITLE_LIMIT = 255; // documented maximum
export const BODY_LIMIT = 2000; // documented maximum (the push shows the first 500)

/**
 * Queue notifications in the caller's transaction (transactional outbox):
 * one in-app inbox entry per item plus one outbox row per delivery channel
 * (TIMELY and/or WEB_PUSH). Duplicates (same dedupeKey) are silently ignored,
 * so a retried action or a refreshed page never notifies twice. If the
 * business transaction rolls back, nothing is queued.
 * Returns the number of NEW logical notifications (not outbox rows).
 */
export async function enqueue(db: Db, items: EnqueueItem[]): Promise<number> {
  if (!items.length) return 0;
  const templates = NOTIFICATION_TEMPLATES as Record<string, { title: string; body: string } | undefined>;
  const needsRules = items.some((i) => !i.channel && isRuleEvent(i.event));
  const rules = needsRules ? await getRules() : null;
  const resolved: (EnqueueItem & { channel: Channel; title: string; body: string; fromTemplate: boolean })[] = [];
  for (const i of items) {
    let channel: Channel = i.channel ?? "TIMELY";
    let title = i.title;
    let body = i.body;
    let fromTemplate = false;
    if (!i.channel && rules && isRuleEvent(i.event)) {
      const rule = rules[i.event];
      if (!rule.enabled) continue; // administrator switched this event off
      channel = rule.channel;
      if (!i.title) {
        const t = ruleText(i.event, rule);
        title = t.title;
        body = i.body ?? t.body;
        fromTemplate = !rule.title && !rule.body;
      }
    }
    const tpl = templates[i.event];
    if (!title && tpl) {
      title = tpl.title;
      body = body ?? tpl.body;
      fromTemplate = true;
    }
    title = (title ?? "").trim().slice(0, TITLE_LIMIT);
    body = (body ?? "").trim().slice(0, BODY_LIMIT);
    if (!title || !body) throw new Error(`Notification text missing for ${i.event}`);
    resolved.push({ ...i, channel, title, body, fromTemplate });
  }
  if (!resolved.length) return 0;

  const keys = resolved.map((i) => i.dedupeKey);
  const [oldRows, oldInbox] = await Promise.all([
    db.notification.findMany({ where: { dedupeKey: { in: [...keys, ...keys.map((k) => k + PUSH_KEY_SUFFIX)] } }, select: { dedupeKey: true } }),
    db.inboxNotification.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } }),
  ]);
  const existing = new Set([...oldRows.map((r) => (r.dedupeKey ?? "").replace(PUSH_KEY_SUFFIX, "")), ...oldInbox.map((r) => r.dedupeKey)]);
  const seen = new Set<string>();
  const rows = resolved.filter((i) => !existing.has(i.dedupeKey) && !seen.has(i.dedupeKey) && seen.add(i.dedupeKey));
  if (!rows.length) return 0;
  const defaultBatch = crypto.randomUUID();
  const inbox = rows.map((i) => ({
    id: crypto.randomUUID(),
    employeeId: i.employeeId,
    title: i.title,
    body: i.body,
    category: (i.category ?? i.event).slice(0, 40),
    link: safeAppPath(i.link ?? null) ?? linkFor(i.event, i.entityType, i.entityId),
    entityType: i.entityType ?? null,
    entityId: i.entityId ?? null,
    source: i.source ?? "AUTOMATION",
    dedupeKey: i.dedupeKey,
  }));
  await db.inboxNotification.createMany({ data: inbox });
  const outbox: Prisma.NotificationCreateManyInput[] = [];
  rows.forEach((i, n) => {
    const base = {
      eventType: i.event,
      source: i.source ?? "AUTOMATION",
      employeeId: i.employeeId,
      title: i.title,
      body: i.body,
      templateKey: i.fromTemplate ? i.event : null,
      status: "QUEUED",
      batchId: i.batchId ?? defaultBatch,
      scheduleId: i.scheduleId ?? null,
      automationKey: i.automationKey ?? null,
      scheduledFor: i.scheduledFor ?? null,
      entityType: i.entityType ?? null,
      entityId: i.entityId ?? null,
      createdById: i.createdById ?? null,
      inboxId: inbox[n].id,
    };
    if (i.channel === "TIMELY" || i.channel === "BOTH") outbox.push({ ...base, channel: "TIMELY", dedupeKey: i.dedupeKey });
    if (i.channel === "WEB_PUSH" || i.channel === "BOTH") outbox.push({ ...base, channel: "WEB_PUSH", dedupeKey: i.dedupeKey + PUSH_KEY_SUFFIX });
  });
  await db.notification.createMany({ data: outbox });
  return rows.length;
}

/** Deliver soon without blocking the request (no-op in tests). */
export function kickDispatcher() {
  if (process.env.VITEST) return;
  setTimeout(() => {
    dispatchNotifications().catch((e) => console.error("[outbox]", e instanceof Error ? e.message : e));
  }, 50);
}

export async function cancelPendingNotifications(employeeId: string, reason: string, db: Db = prisma) {
  const r = await db.notification.updateMany({
    where: { employeeId, status: { in: ["QUEUED", "SENDING"] } },
    data: { status: "CANCELLED", statusNote: reason, nextAttemptAt: null, lockedUntil: null },
  });
  return r.count;
}

// ------------------------------------------------------------------ dispatcher

const sentTimes: number[] = [];
function requestSlotAvailable(now: number) {
  while (sentTimes.length && sentTimes[0] <= now - 60_000) sentTimes.shift();
  return sentTimes.length < MAX_REQUESTS_PER_MINUTE;
}
export function resetDispatcherState() {
  sentTimes.length = 0;
  running = false;
}

let running = false;

export type DispatchReport = {
  sent: number;
  simulated: number;
  skipped: number;
  cancelled: number;
  failed: number;
  requeued: number;
  batches: number;
  paused: string | null;
  /** Web Push results (separate provider, same lock). */
  push?: PushReport;
};

const DISPATCH_LOCK = "notification-dispatch";

/**
 * Deliver due notifications. Runs under a database lock, so the web process
 * (kickDispatcher) and the cron scheduler never send the same rows twice.
 */
export async function dispatchNotifications(now = new Date()): Promise<DispatchReport> {
  const report: DispatchReport = { sent: 0, simulated: 0, skipped: 0, cancelled: 0, failed: 0, requeued: 0, batches: 0, paused: null };
  if (running) return report;
  running = true;
  try {
    const r = await withLock(DISPATCH_LOCK, LOCK_MS + 60_000, async () => {
      await dispatchLocked(now, report);
      // Web Push is independent of Timely pauses/quotas.
      report.push = await dispatchWebPush(new Date(Math.max(now.getTime(), Date.now())));
      return report;
    });
    if (r === null) report.paused = "LOCKED";
    return report;
  } finally {
    running = false;
  }
}

async function dispatchLocked(now: Date, report: DispatchReport): Promise<DispatchReport> {
  {
    // Crash recovery: a batch left SENDING goes back to the queue with its key.
    await prisma.notification.updateMany({
      where: { channel: "TIMELY", status: "SENDING", lockedUntil: { lt: now } },
      data: { status: "QUEUED", lockedUntil: null },
    });

    const due = await prisma.notification.findMany({
      where: { channel: "TIMELY", status: "QUEUED", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      include: { employee: { select: { isActive: true, employmentStatus: true, timelyEmployeeId: true, notificationsEnabled: true } } },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
    if (!due.length) return report;

    const live = await notificationsLive();
    const settings = await getSettings();
    const testMode = settings["timely.notifyTestMode"] !== "false";
    const allow = new Set(await getAllowlist());

    const sendable: typeof due = [];
    for (const n of due) {
      const e = n.employee;
      if (!e.isActive || e.employmentStatus !== "ACTIVE") {
        await finish(n.id, "CANCELLED", "Ажилтны хандалт хаагдсан тул цуцалсан");
        report.cancelled++;
      } else if (!e.notificationsEnabled && n.source !== "TEST") {
        await finish(n.id, "SKIPPED", "Ажилтанд мэдэгдэл илгээхгүй гэж тохируулсан");
        report.skipped++;
      } else if (!e.timelyEmployeeId || !/^\d+$/.test(e.timelyEmployeeId)) {
        await finish(n.id, "SKIPPED", "Ажилтан Timely-тэй холбогдоогүй");
        report.skipped++;
      } else if (!live) {
        await prisma.notification.update({
          where: { id: n.id },
          data: { status: "SIMULATED", isSimulated: true, statusNote: "Туршилтын горим — Timely руу илгээгээгүй", sentAt: now, nextAttemptAt: null },
        });
        report.simulated++;
      } else if (testMode && !allow.has(n.employeeId)) {
        await finish(n.id, "SKIPPED", "Туршилтын горим: зөвшөөрөгдсөн жагсаалтад ороогүй");
        report.skipped++;
      } else sendable.push(n);
    }
    if (!sendable.length) return report;

    const pausedUntil = settings["timely.notifyPausedUntil"] ? new Date(settings["timely.notifyPausedUntil"]) : null;
    if (pausedUntil && pausedUntil > now) {
      report.paused = settings["timely.notifyPauseReason"] || "PAUSED";
      return report;
    }

    // Group: existing batches keep their members and key; new rows group by text.
    const batches = new Map<string, typeof sendable>();
    for (const n of sendable.filter((x) => x.sendBatchId)) {
      const list = batches.get(n.sendBatchId!) ?? [];
      list.push(n);
      batches.set(n.sendBatchId!, list);
    }
    const byText = new Map<string, typeof sendable>();
    for (const n of sendable.filter((x) => !x.sendBatchId)) {
      const k = `${n.title}\u0000${n.body}`;
      const list = byText.get(k) ?? [];
      list.push(n);
      byText.set(k, list);
    }
    for (const list of byText.values()) {
      for (let i = 0; i < list.length; i += BATCH_MAX) {
        const chunk = list.slice(i, i + BATCH_MAX);
        const id = crypto.randomUUID();
        await prisma.notification.updateMany({
          where: { id: { in: chunk.map((c) => c.id) } },
          data: { sendBatchId: id, idempotencyKey: `mixel-${id}` },
        });
        batches.set(id, chunk.map((c) => ({ ...c, sendBatchId: id, idempotencyKey: `mixel-${id}` })));
      }
    }

    for (const [batchId, rows] of batches) {
      if (!requestSlotAvailable(Date.now())) break; // the rest waits for the next tick
      sentTimes.push(Date.now());
      report.batches++;
      const ids = rows.map((r) => r.id);
      await prisma.notification.updateMany({
        where: { id: { in: ids } },
        data: { status: "SENDING", lockedUntil: new Date(now.getTime() + LOCK_MS), attempts: { increment: 1 } },
      });
      const attempts = Math.max(...rows.map((r) => r.attempts)) + 1;
      const workerIds = rows.map((r) => Number(r.employee.timelyEmployeeId));
      const result = await timelySend({ title: rows[0].title, body: rows[0].body, workerIds, idempotencyKey: rows[0].idempotencyKey ?? `mixel-${batchId}` });
      const stop = await applyResult(rows, result, attempts, now, report);
      if (stop) break;
    }
    return report;
  }
}

async function finish(id: string, status: string, note: string) {
  await prisma.notification.update({ where: { id }, data: { status, statusNote: note, nextAttemptAt: null, lockedUntil: null } });
}

type Row = { id: string; employee: { timelyEmployeeId: string | null } };

/** Returns true when dispatching must stop for this tick (auth problem, rate limit). */
async function applyResult(rows: Row[], r: SendResult, attempts: number, now: Date, report: DispatchReport): Promise<boolean> {
  const ids = rows.map((x) => x.id);
  if (r.ok) {
    const unmatched = new Set(r.unmatchedWorkerIds);
    const failedIds = rows.filter((x) => unmatched.has(Number(x.employee.timelyEmployeeId))).map((x) => x.id);
    const okIds = ids.filter((id) => !failedIds.includes(id));
    await prisma.notification.updateMany({
      where: { id: { in: okIds } },
      data: {
        status: "SENT",
        httpStatus: 200,
        providerId: String(r.notificationId),
        recipientCount: r.recipientCount,
        duplicate: r.duplicate,
        sentAt: now,
        lockedUntil: null,
        nextAttemptAt: null,
        statusNote: r.duplicate ? "Давтан хүсэлт: Timely өмнө нь хүлээн авсан (дахин илгээгээгүй)" : "Timely хүлээн авсан (уншсан эсэх тодорхойгүй)",
      },
    });
    if (failedIds.length) {
      await prisma.notification.updateMany({
        where: { id: { in: failedIds } },
        data: { status: "FAILED", httpStatus: 200, retryable: false, lockedUntil: null, nextAttemptAt: null, statusNote: "Timely-д идэвхтэй ажилтан олдсонгүй" },
      });
    }
    report.sent += okIds.length;
    report.failed += failedIds.length;
    await setSetting("timely.lastApiSuccessAt", now.toISOString());
    if (r.quota) await saveQuota(r.quota, now);
    return false;
  }

  await setSetting("timely.lastApiErrorAt", now.toISOString());
  await setSetting("timely.lastApiError", `Мэдэгдэл: HTTP ${r.httpStatus ?? "—"} ${r.message}`.slice(0, 300));
  const fail = async (retryable: boolean, note: string) => {
    await prisma.notification.updateMany({
      where: { id: { in: ids } },
      data: { status: "FAILED", httpStatus: r.httpStatus, retryable, lockedUntil: null, nextAttemptAt: null, statusNote: note.slice(0, 300) },
    });
    report.failed += ids.length;
  };
  const requeue = async (delayMs: number, countAttempt: boolean, note: string) => {
    await prisma.notification.updateMany({
      where: { id: { in: ids } },
      data: {
        status: "QUEUED",
        httpStatus: r.httpStatus,
        lockedUntil: null,
        nextAttemptAt: new Date(now.getTime() + delayMs),
        statusNote: note.slice(0, 300),
        ...(countAttempt ? {} : { attempts: { decrement: 1 } }),
      },
    });
    report.requeued += ids.length;
  };

  switch (r.kind) {
    case "validation":
      await fail(false, `Timely хүсэлтийг хүлээж авсангүй (400): ${r.message}`);
      return false;
    case "no_match":
      await fail(false, "Timely-д идэвхтэй ажилтан олдсонгүй (422)");
      return false;
    case "auth":
    case "scope": {
      await fail(true, r.kind === "auth" ? "Timely API түлхүүр буруу/идэвхгүй (401)" : "Түлхүүрт notification:send эрх алга (403)");
      await pause(new Date(now.getTime() + 30 * 60_000), "AUTH");
      await logIntegration({ integration: "TIMELY", operation: "notifications", level: "ERROR", message: "Мэдэгдлийн дараалал түр зогслоо: нэвтрэлт/эрхийн алдаа", httpStatus: r.httpStatus });
      report.paused = "AUTH";
      return true;
    }
    case "conflict":
      await requeue((r.retryAfterSec ?? 30) * 1000, false, "Ижил түлхүүртэй хүсэлт боловсруулагдаж байна (409), дахин оролдоно");
      return false;
    case "rate": {
      const waitMs = Math.max(5, r.retryAfterSec ?? 60) * 1000;
      await requeue(waitMs, false, "Timely хязгаарт хүрсэн (429), хүлээж байна");
      if (r.quota) await saveQuota(r.quota, now);
      await pause(new Date(now.getTime() + waitMs), r.quota && r.quota.sends.remaining <= 0 ? "QUOTA" : "RATE");
      report.paused = "RATE";
      return true;
    }
    default: {
      // network / 5xx / unexpected response: safe to retry with the same Idempotency-Key
      if (attempts >= MAX_ATTEMPTS) await fail(true, `Түр зуурын алдаа ${MAX_ATTEMPTS} удаа давтагдсан: ${r.message}`);
      else await requeue(BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)], true, `Түр зуурын алдаа, дахин оролдоно: ${r.message}`);
      return false;
    }
  }
}

async function pause(until: Date, reason: string) {
  await setSetting("timely.notifyPausedUntil", until.toISOString());
  await setSetting("timely.notifyPauseReason", reason);
}

async function saveQuota(q: NonNullable<Extract<SendResult, { ok: true }>["quota"]>, now: Date) {
  await setSetting("timely.quota", JSON.stringify({ ...q, at: now.toISOString() }));
  if (q.sends.remaining <= 0 && q.resetsAt) {
    const reset = new Date(q.resetsAt);
    if (reset > now) {
      // Exhausted: no retries until the reset. Shown to administrators on the
      // management pages. The quota is shared by every system that uses the
      // same Timely company (e.g. the CRM).
      await pause(reset, "QUOTA");
      await logIntegration({ integration: "TIMELY", operation: "notifications", level: "WARN", message: `Өдрийн мэдэгдлийн квот дууслаа. ${reset.toISOString()} хүртэл илгээхгүй.` });
    }
  }
}

/** Admin: put an eligible FAILED notification back in the queue. */
export async function retryNotification(id: string, actorId: string): Promise<boolean> {
  const n = await prisma.notification.findUnique({ where: { id } });
  if (!n || n.status !== "FAILED" || !n.retryable) return false;
  if (n.channel === "WEB_PUSH") {
    await prisma.notification.update({ where: { id }, data: { status: "QUEUED", attempts: 0, nextAttemptAt: null, lockedUntil: null, statusNote: "Админ дахин илгээхээр дараалалд оруулсан" } });
    await audit(actorId, "NOTIFICATION_RETRY", "NOTIFICATION", id);
    return true;
  }
  if (n.channel !== "TIMELY") return false;
  // If Timely may have processed the original request (network/5xx), keep the
  // key so a repeat is recognised as a duplicate; otherwise start a new batch.
  const keepKey = n.httpStatus === null || n.httpStatus >= 500 || n.httpStatus === 200;
  await prisma.notification.update({
    where: { id },
    data: {
      status: "QUEUED",
      attempts: 0,
      nextAttemptAt: null,
      lockedUntil: null,
      statusNote: "Админ дахин илгээхээр дараалалд оруулсан",
      ...(keepKey ? {} : { sendBatchId: null, idempotencyKey: null }),
    },
  });
  await audit(actorId, "NOTIFICATION_RETRY", "NOTIFICATION", id);
  return true;
}
