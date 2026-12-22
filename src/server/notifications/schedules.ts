// Manual notifications: send now, schedule once, or repeat on chosen
// weekdays. Everything is stored in the database and processed by the cron
// scheduler (npm run jobs:run), so it works when nobody is signed in.
//
//   * recipients are re-validated on the server (directory.ts) when saved AND
//     when each occurrence is sent (a person who left is skipped);
//   * an occurrence is sent at most once (dedupeKey per schedule, occurrence
//     and employee) and never later than GRACE after its time — a cron outage
//     does not produce a burst of obsolete notifications;
//   * there is no "send to everyone" default: recipients are always explicit.
import crypto from "crypto";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { isAdmin, type Actor } from "@/server/access";
import { filterEligible } from "@/server/directory";
import { BODY_LIMIT, TITLE_LIMIT, enqueue, kickDispatcher } from "@/server/notifications/outbox";
import { getSettings, intSetting } from "@/server/settings";
import { DomainError } from "@/server/tasks";
import { showTestAccounts } from "@/server/env";
import { isMock } from "@/server/timely/service";
import { ubDate, ubDayKey, ubParts } from "@/lib/format";

export const REPEATS = ["ONCE", "WORKDAYS", "WEEKLY"] as const;
export type Repeat = (typeof REPEATS)[number];
export const GRACE_MS = 2 * 60 * 60_000;
const MAX_RECIPIENTS = 1000; // documented per-request maximum

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type MessageInput = { title: string; body: string; recipientIds: string[]; confirmCount?: string };
export type ScheduleInput = MessageInput & { repeat: string; date: string; time: string; weekdays: string[] };

function cleanText(title: string, body: string) {
  const t = title.trim().replace(/\s+/g, " ");
  const b = body.trim();
  if (!t) throw new DomainError("Гарчгийг бичнэ үү.");
  if (!b) throw new DomainError("Мэдэгдлийн текстийг бичнэ үү.");
  if (t.length > TITLE_LIMIT) throw new DomainError(`Гарчиг ${TITLE_LIMIT} тэмдэгтээс ихгүй байна.`);
  if (b.length > BODY_LIMIT) throw new DomainError(`Текст ${BODY_LIMIT} тэмдэгтээс ихгүй байна.`);
  return { title: t, body: b };
}

async function cleanRecipients(actor: Actor, ids: string[], confirmCount: string | undefined) {
  if (!isAdmin(actor)) throw new DomainError("Энэ үйлдлийг хийх эрх танд алга.");
  if (!ids.length) throw new DomainError("Хүлээн авагчийг сонгоно уу.");
  if (ids.length > MAX_RECIPIENTS) throw new DomainError(`Нэг удаад ${MAX_RECIPIENTS}-аас олон хүн сонгох боломжгүй.`);
  const ok = await filterEligible(actor, "notify", ids);
  if (ok.length !== new Set(ids).size) throw new DomainError("Сонгосон хүмүүсийн зарим нь мэдэгдэл хүлээн авах боломжгүй (идэвхгүй, Timely-тэй холбогдоогүй эсвэл мэдэгдэл хаасан). Жагсаалтаа шинэчилнэ үү.");
  const limit = intSetting((await getSettings())["notify.confirmAbove"], 20, 1, 1000);
  if (ok.length > limit && confirmCount !== String(ok.length)) {
    throw new DomainError(`${ok.length} хүнд илгээх гэж байна. Баталгаажуулахын тулд хүлээн авагчийн тоог (${ok.length}) бичнэ үү.`);
  }
  return ok;
}

/** Send immediately (queued and dispatched right away). Returns the history batch id. */
export async function sendNow(actor: Actor, input: MessageInput): Promise<{ batchId: string; count: number }> {
  const { title, body } = cleanText(input.title, input.body);
  const ids = await cleanRecipients(actor, input.recipientIds, input.confirmCount);
  const batchId = `MANUAL:${crypto.randomUUID()}`;
  const count = await enqueue(
    prisma,
    ids.map((employeeId) => ({ event: "MANUAL" as const, employeeId, dedupeKey: `${batchId}:${employeeId}`, source: "MANUAL" as const, title, body, batchId, createdById: actor.id })),
  );
  await audit(actor.id, "NOTIFICATION_SENT_MANUAL", "NOTIFICATION_BATCH", batchId, { recipients: count });
  kickDispatcher();
  return { batchId, count };
}

function cleanSchedule(input: Pick<ScheduleInput, "repeat" | "date" | "time" | "weekdays">) {
  const repeat = (REPEATS as readonly string[]).includes(input.repeat) ? (input.repeat as Repeat) : null;
  if (!repeat) throw new DomainError("Давтамжийг сонгоно уу.");
  if (!TIME_RE.test(input.time)) throw new DomainError("Цагийг ЦЦ:ММ хэлбэрээр оруулна уу.");
  if (!DATE_RE.test(input.date)) throw new DomainError("Огноог сонгоно уу.");
  let weekdays: string | null = null;
  if (repeat === "WORKDAYS") weekdays = "1,2,3,4,5";
  if (repeat === "WEEKLY") {
    const days = Array.from(new Set(input.weekdays.map((d) => parseInt(d, 10)).filter((n) => n >= 0 && n <= 6))).sort();
    if (!days.length) throw new DomainError("Долоо хоногийн өдрийг сонгоно уу.");
    weekdays = days.join(",");
  }
  return { repeat, timeOfDay: input.time, startDate: input.date, weekdays };
}

function at(day: string, hhmm: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return ubDate(y, m, d, hh, mm);
}

/** The first occurrence strictly after `after` (Asia/Ulaanbaatar), or null. */
export function nextOccurrence(s: { repeat: string; timeOfDay: string; startDate: string; weekdays: string | null }, after: Date): Date | null {
  if (s.repeat === "ONCE") {
    const t = at(s.startDate, s.timeOfDay);
    return t > after ? t : null;
  }
  const days = new Set((s.weekdays ?? "").split(",").map(Number));
  const start = at(s.startDate, "00:00");
  const from = after > start ? after : start;
  for (let i = 0; i <= 14; i++) {
    const probe = new Date(from.getTime() + i * 86400_000);
    const day = ubDayKey(probe);
    if (!days.has(ubParts(at(day, "12:00")).weekday)) continue;
    const t = at(day, s.timeOfDay);
    if (t > after && t >= start) return t;
  }
  return null;
}

export async function createSchedule(actor: Actor, input: ScheduleInput, now = new Date()) {
  const { title, body } = cleanText(input.title, input.body);
  const ids = await cleanRecipients(actor, input.recipientIds, input.confirmCount);
  const cfg = cleanSchedule(input);
  const nextRunAt = nextOccurrence(cfg, now);
  if (!nextRunAt) throw new DomainError("Сонгосон огноо, цаг өнгөрсөн байна.");
  const s = await prisma.scheduledNotification.create({
    data: { title, body, ...cfg, nextRunAt, createdById: actor.id, recipients: { create: ids.map((employeeId) => ({ employeeId })) } },
  });
  await audit(actor.id, "NOTIFICATION_SCHEDULED", "SCHEDULE", s.id, { repeat: cfg.repeat, recipients: ids.length });
  return s;
}

export async function updateSchedule(actor: Actor, id: string, input: ScheduleInput, now = new Date()) {
  const existing = await prisma.scheduledNotification.findUnique({ where: { id } });
  if (!existing || !["ACTIVE", "PAUSED"].includes(existing.status)) throw new DomainError("Товлосон мэдэгдэл олдсонгүй.");
  const { title, body } = cleanText(input.title, input.body);
  const ids = await cleanRecipients(actor, input.recipientIds, input.confirmCount);
  const cfg = cleanSchedule(input);
  const nextRunAt = nextOccurrence(cfg, now);
  if (!nextRunAt) throw new DomainError("Сонгосон огноо, цаг өнгөрсөн байна.");
  await prisma.$transaction([
    prisma.scheduledNotificationRecipient.deleteMany({ where: { scheduleId: id } }),
    prisma.scheduledNotification.update({
      where: { id },
      data: { title, body, ...cfg, nextRunAt, recipients: { create: ids.map((employeeId) => ({ employeeId })) } },
    }),
  ]);
  await audit(actor.id, "SCHEDULE_UPDATED", "SCHEDULE", id, { repeat: cfg.repeat, recipients: ids.length });
}

export async function setScheduleStatus(actor: Actor, id: string, action: "PAUSE" | "RESUME" | "CANCEL", now = new Date()) {
  if (!isAdmin(actor)) throw new DomainError("Энэ үйлдлийг хийх эрх танд алга.");
  const s = await prisma.scheduledNotification.findUnique({ where: { id } });
  if (!s) throw new DomainError("Товлосон мэдэгдэл олдсонгүй.");
  if (action === "PAUSE") {
    if (s.status !== "ACTIVE") throw new DomainError("Зөвхөн идэвхтэй мэдэгдлийг түр зогсооно.");
    await prisma.scheduledNotification.update({ where: { id }, data: { status: "PAUSED" } });
  } else if (action === "RESUME") {
    if (s.status !== "PAUSED") throw new DomainError("Зөвхөн түр зогссон мэдэгдлийг үргэлжлүүлнэ.");
    // Missed occurrences while paused are not sent: continue from now.
    const nextRunAt = nextOccurrence(s, now);
    await prisma.scheduledNotification.update({ where: { id }, data: { status: nextRunAt ? "ACTIVE" : "COMPLETED", nextRunAt } });
  } else {
    if (!["ACTIVE", "PAUSED"].includes(s.status)) throw new DomainError("Энэ мэдэгдлийг цуцлах боломжгүй.");
    await prisma.scheduledNotification.update({ where: { id }, data: { status: "CANCELLED", nextRunAt: null } });
  }
  await audit(actor.id, `SCHEDULE_${action}`, "SCHEDULE", id);
}

export type ScheduleRunSummary = { due: number; sent: number; skippedLate: number; recipients: number };

/** Cron step: send every occurrence whose time has passed (once), then move to the next one. */
export async function processDueSchedules(now = new Date(), opts: { dryRun?: boolean } = {}): Promise<ScheduleRunSummary> {
  const out: ScheduleRunSummary = { due: 0, sent: 0, skippedLate: 0, recipients: 0 };
  const due = await prisma.scheduledNotification.findMany({
    where: { status: "ACTIVE", nextRunAt: { lte: now } },
    include: { recipients: { select: { employeeId: true } } },
    orderBy: { nextRunAt: "asc" },
    take: 200,
  });
  out.due = due.length;
  for (const s of due) {
    const occurrence = s.nextRunAt!;
    const late = now.getTime() - occurrence.getTime() > GRACE_MS;
    let ids: string[] = [];
    if (!late) {
      const where: Record<string, unknown> = { id: { in: s.recipients.map((r) => r.employeeId) }, isActive: true, employmentStatus: "ACTIVE", notificationsEnabled: true, timelyEmployeeId: { not: null } };
      if (!showTestAccounts() && !isMock()) where.isTestParticipant = false;
      ids = (await prisma.employee.findMany({ where, select: { id: true } })).map((e) => e.id);
    }
    if (opts.dryRun) {
      if (late) out.skippedLate++;
      else {
        out.sent++;
        out.recipients += ids.length;
      }
      continue;
    }
    const next = nextOccurrence(s, occurrence);
    const batchId = `SCHED:${s.id}:${occurrence.getTime()}`;
    await prisma.$transaction(async (tx) => {
      // Claim this occurrence (a concurrent run sees nextRunAt changed and does nothing).
      const claimed = await tx.scheduledNotification.updateMany({
        where: { id: s.id, status: "ACTIVE", nextRunAt: occurrence },
        data: { nextRunAt: next, status: next ? "ACTIVE" : "COMPLETED", ...(late ? {} : { lastRunAt: now, runCount: { increment: 1 } }) },
      });
      if (claimed.count !== 1 || late) return;
      await enqueue(
        tx,
        ids.map((employeeId) => ({
          event: "SCHEDULED" as const,
          employeeId,
          dedupeKey: `${batchId}:${employeeId}`,
          source: "SCHEDULED" as const,
          title: s.title,
          body: s.body,
          batchId,
          scheduleId: s.id,
          scheduledFor: occurrence,
          createdById: s.createdById,
        })),
      );
    });
    if (late) out.skippedLate++;
    else {
      out.sent++;
      out.recipients += ids.length;
    }
  }
  return out;
}
