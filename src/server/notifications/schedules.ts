// Manual notifications (Notification Center): send now, schedule once, or
// repeat daily (one or more times), on workdays, on chosen weekdays, on
// chosen days of the month, or every N minutes (>= 60), optionally between a
// start and end date. Delivered by Timely, Web Push or both. Everything is
// stored in the database and processed by the existing cron scheduler
// (npm run jobs:run), so it works when nobody is signed in.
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
import { eligibleWhere, filterEligible, pickerPeople } from "@/server/directory";
import { pushConfig } from "@/server/push/webpush";
import { BODY_LIMIT, TITLE_LIMIT, enqueue, kickDispatcher } from "@/server/notifications/outbox";
import { getSettings, intSetting } from "@/server/settings";
import { DomainError } from "@/server/tasks";
import { showTestAccounts } from "@/server/env";
import { isMock } from "@/server/timely/service";
import { MIN_INTERVAL_MINUTES, TIME_RE, nextOccurrence } from "@/lib/schedule-time";
import { isChannel, safeAppPath, type Channel } from "@/lib/notify-links";

export const REPEATS = ["ONCE", "DAILY", "WORKDAYS", "WEEKLY", "MONTHLY", "INTERVAL"] as const;
export { MIN_INTERVAL_MINUTES, nextOccurrence, previewOccurrences, type ScheduleShape } from "@/lib/schedule-time";
export type Repeat = (typeof REPEATS)[number];
export const GRACE_MS = 2 * 60 * 60_000;
const MAX_RECIPIENTS = 1000; // documented per-request maximum

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type MessageInput = {
  title: string;
  body: string;
  recipientIds: string[];
  confirmCount?: string;
  channel?: string;
  link?: string;
  category?: string;
  /** Whole-group selections, resolved to people on the server. */
  departmentIds?: string[];
  roleCodes?: string[];
  allEmployees?: boolean;
};
export type ScheduleInput = MessageInput & {
  repeat: string;
  date: string;
  time: string;
  weekdays: string[];
  extraTimes?: string;
  monthDays?: string;
  intervalMinutes?: string;
  endDate?: string;
};

function cleanMeta(input: Pick<MessageInput, "channel" | "link" | "category">) {
  const channel: Channel = input.channel && isChannel(input.channel) ? input.channel : "TIMELY";
  const link = input.link ? safeAppPath(input.link) : null;
  if (input.link && !link) throw new DomainError("Очих хуудас буруу байна.");
  const category = (input.category ?? "").replace(/[^A-Z_]/g, "").slice(0, 40) || "GENERAL_ANNOUNCEMENT";
  return { channel, link, category };
}

function cleanText(title: string, body: string) {
  const t = title.trim().replace(/\s+/g, " ");
  const b = body.trim();
  if (!t) throw new DomainError("Гарчгийг бичнэ үү.");
  if (!b) throw new DomainError("Мэдэгдлийн текстийг бичнэ үү.");
  if (t.length > TITLE_LIMIT) throw new DomainError(`Гарчиг ${TITLE_LIMIT} тэмдэгтээс ихгүй байна.`);
  if (b.length > BODY_LIMIT) throw new DomainError(`Текст ${BODY_LIMIT} тэмдэгтээс ихгүй байна.`);
  return { title: t, body: b };
}

/** Selected people + whole departments / roles / everyone, resolved on the server. */
export async function resolveRecipients(actor: Actor, input: Pick<MessageInput, "recipientIds" | "departmentIds" | "roleCodes" | "allEmployees" | "channel">): Promise<string[]> {
  const purpose = input.channel === "WEB_PUSH" || input.channel === "BOTH" ? "push" : "notify";
  const ids = new Set(input.recipientIds);
  const groups: Record<string, unknown>[] = [];
  if (input.allEmployees) groups.push({});
  if (input.departmentIds?.length) groups.push({ departmentId: { in: input.departmentIds.slice(0, 100) } });
  if (input.roleCodes?.length) groups.push({ roles: { some: { role: { code: { in: input.roleCodes.slice(0, 5) } } } } });
  if (groups.length) {
    const where = await eligibleWhere(actor, purpose);
    if (where) {
      const rows = await prisma.employee.findMany({ where: { AND: [where, { OR: groups }] }, select: { id: true }, take: MAX_RECIPIENTS + 1 });
      for (const r of rows) ids.add(r.id);
    }
  }
  return [...ids];
}

async function cleanRecipients(actor: Actor, ids: string[], confirmCount: string | undefined, channel: Channel = "TIMELY") {
  if (!isAdmin(actor)) throw new DomainError("Энэ үйлдлийг хийх эрх танд алга.");
  if (!ids.length) throw new DomainError("Хүлээн авагчийг сонгоно уу.");
  if (ids.length > MAX_RECIPIENTS) throw new DomainError(`Нэг удаад ${MAX_RECIPIENTS}-аас олон хүн сонгох боломжгүй.`);
  const ok = await filterEligible(actor, channel === "TIMELY" ? "notify" : "push", ids);
  if (ok.length !== new Set(ids).size) throw new DomainError(channel === "TIMELY" ? "Сонгосон хүмүүсийн зарим нь мэдэгдэл хүлээн авах боломжгүй (идэвхгүй, Timely-тэй холбогдоогүй эсвэл мэдэгдэл хаасан). Жагсаалтаа шинэчилнэ үү." : "Сонгосон хүмүүсийн зарим нь идэвхгүй эсвэл мэдэгдэл хаасан байна. Жагсаалтаа шинэчилнэ үү.");
  const limit = intSetting((await getSettings())["notify.confirmAbove"], 20, 1, 1000);
  if (ok.length > limit && confirmCount !== String(ok.length)) {
    throw new DomainError(`${ok.length} хүнд илгээх гэж байна. Баталгаажуулахын тулд хүлээн авагчийн тоог (${ok.length}) бичнэ үү.`);
  }
  return ok;
}

/** Send immediately (queued and dispatched right away). Returns the history batch id. */
export async function sendNow(actor: Actor, input: MessageInput): Promise<{ batchId: string; count: number }> {
  const { title, body } = cleanText(input.title, input.body);
  const meta = cleanMeta(input);
  const ids = await cleanRecipients(actor, await resolveRecipients(actor, input), input.confirmCount, meta.channel);
  const batchId = `MANUAL:${crypto.randomUUID()}`;
  const count = await enqueue(
    prisma,
    ids.map((employeeId) => ({ event: "MANUAL" as const, employeeId, dedupeKey: `${batchId}:${employeeId}`, source: "MANUAL" as const, title, body, batchId, createdById: actor.id, channel: meta.channel, link: meta.link, category: meta.category })),
  );
  await audit(actor.id, "NOTIFICATION_SENT_MANUAL", "NOTIFICATION_BATCH", batchId, { recipients: count, channel: meta.channel });
  kickDispatcher();
  return { batchId, count };
}

function cleanSchedule(input: Pick<ScheduleInput, "repeat" | "date" | "time" | "weekdays" | "extraTimes" | "monthDays" | "intervalMinutes" | "endDate">) {
  const repeat = (REPEATS as readonly string[]).includes(input.repeat) ? (input.repeat as Repeat) : null;
  if (!repeat) throw new DomainError("Давтамжийг сонгоно уу.");
  if (!TIME_RE.test(input.time)) throw new DomainError("Цагийг ЦЦ:ММ хэлбэрээр оруулна уу.");
  if (!DATE_RE.test(input.date)) throw new DomainError("Огноог сонгоно уу.");
  let weekdays: string | null = null;
  let extraTimes: string | null = null;
  let monthDays: string | null = null;
  let intervalMinutes: number | null = null;
  const endDate = input.endDate && repeat !== "ONCE" ? input.endDate : null;
  if (endDate && (!DATE_RE.test(endDate) || endDate < input.date)) throw new DomainError("Дуусах огноо эхлэх огнооноос хойш байна.");
  if (repeat === "WORKDAYS") weekdays = "1,2,3,4,5";
  if (repeat === "DAILY") weekdays = "0,1,2,3,4,5,6";
  if (repeat === "WEEKLY") {
    const days = Array.from(new Set(input.weekdays.map((d) => parseInt(d, 10)).filter((n) => n >= 0 && n <= 6))).sort();
    if (!days.length) throw new DomainError("Долоо хоногийн өдрийг сонгоно уу.");
    weekdays = days.join(",");
  }
  if (["DAILY", "WORKDAYS", "WEEKLY", "MONTHLY"].includes(repeat) && input.extraTimes?.trim()) {
    const times = Array.from(new Set(input.extraTimes.split(/[,\s]+/).filter(Boolean)));
    if (times.length > 6 || times.some((t) => !TIME_RE.test(t))) throw new DomainError("Нэмэлт цагийг ЦЦ:ММ хэлбэрээр, таслалаар (ихдээ 6) оруулна уу.");
    const extra = times.filter((t) => t !== input.time).sort();
    extraTimes = extra.length ? extra.join(",") : null;
  }
  if (repeat === "MONTHLY") {
    const parts = Array.from(new Set((input.monthDays ?? "").toUpperCase().split(/[,\s]+/).filter(Boolean)));
    const ok = parts.filter((p) => p === "L" || (/^\d{1,2}$/.test(p) && +p >= 1 && +p <= 31));
    if (!ok.length || ok.length !== parts.length) throw new DomainError("Сарын өдрүүдийг 1–31 эсвэл L (сарын сүүлийн өдөр) гэж таслалаар оруулна уу.");
    monthDays = ok.sort((a, b) => (a === "L" ? 99 : +a) - (b === "L" ? 99 : +b)).join(",");
  }
  if (repeat === "INTERVAL") {
    const n = parseInt(input.intervalMinutes ?? "", 10);
    if (!Number.isFinite(n) || n < MIN_INTERVAL_MINUTES || n > 7 * 24 * 60) throw new DomainError(`Давтамжийн завсар ${MIN_INTERVAL_MINUTES} минутаас 7 хоногийн хооронд байна.`);
    intervalMinutes = n;
  }
  return { repeat, timeOfDay: input.time, startDate: input.date, weekdays, extraTimes, monthDays, intervalMinutes, endDate };
}

export async function createSchedule(actor: Actor, input: ScheduleInput, now = new Date()) {
  const { title, body } = cleanText(input.title, input.body);
  const meta = cleanMeta(input);
  const ids = await cleanRecipients(actor, await resolveRecipients(actor, input), input.confirmCount, meta.channel);
  const cfg = cleanSchedule(input);
  const nextRunAt = nextOccurrence(cfg, now);
  if (!nextRunAt) throw new DomainError("Сонгосон огноо, цаг өнгөрсөн байна.");
  const s = await prisma.scheduledNotification.create({
    data: { title, body, ...cfg, ...meta, nextRunAt, createdById: actor.id, recipients: { create: ids.map((employeeId) => ({ employeeId })) } },
  });
  await audit(actor.id, "NOTIFICATION_SCHEDULED", "SCHEDULE", s.id, { repeat: cfg.repeat, recipients: ids.length, channel: meta.channel });
  return s;
}

export async function updateSchedule(actor: Actor, id: string, input: ScheduleInput, now = new Date()) {
  const existing = await prisma.scheduledNotification.findUnique({ where: { id } });
  if (!existing || !["ACTIVE", "PAUSED"].includes(existing.status)) throw new DomainError("Товлосон мэдэгдэл олдсонгүй.");
  const { title, body } = cleanText(input.title, input.body);
  const meta = cleanMeta(input);
  const ids = await cleanRecipients(actor, await resolveRecipients(actor, input), input.confirmCount, meta.channel);
  const cfg = cleanSchedule(input);
  const nextRunAt = nextOccurrence(cfg, now);
  if (!nextRunAt) throw new DomainError("Сонгосон огноо, цаг өнгөрсөн байна.");
  await prisma.$transaction([
    prisma.scheduledNotificationRecipient.deleteMany({ where: { scheduleId: id } }),
    prisma.scheduledNotification.update({
      where: { id },
      data: { title, body, ...cfg, ...meta, nextRunAt, recipients: { create: ids.map((employeeId) => ({ employeeId })) } },
    }),
  ]);
  await audit(actor.id, "SCHEDULE_UPDATED", "SCHEDULE", id, { repeat: cfg.repeat, recipients: ids.length });
}

export async function setScheduleStatus(actor: Actor, id: string, action: "PAUSE" | "RESUME" | "CANCEL" | "DELETE", now = new Date()) {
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
  } else if (action === "DELETE") {
    // History (sent notifications) is kept: notifications.scheduleId becomes NULL.
    await prisma.scheduledNotification.delete({ where: { id } });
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
      const where: Record<string, unknown> = { id: { in: s.recipients.map((r) => r.employeeId) }, isActive: true, employmentStatus: "ACTIVE", notificationsEnabled: true, ...(s.channel === "TIMELY" ? { timelyEmployeeId: { not: null } } : {}) };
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
    // Missed-run policy: occurrences older than GRACE are not caught up one by
    // one after an outage — continue from the first occurrence within GRACE.
    let next = nextOccurrence(s, occurrence);
    if (next && now.getTime() - next.getTime() > GRACE_MS) next = nextOccurrence(s, new Date(now.getTime() - GRACE_MS));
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
          channel: isChannel(s.channel) ? s.channel : "TIMELY",
          link: s.link,
          category: s.category ?? "SCHEDULED",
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

/** "Run once now" for a schedule: sends the current text to its recipients without changing the schedule. */
export async function runScheduleNow(actor: Actor, id: string, now = new Date()) {
  if (!isAdmin(actor)) throw new DomainError("Энэ үйлдлийг хийх эрх танд алга.");
  const s = await prisma.scheduledNotification.findUnique({ where: { id }, include: { recipients: { select: { employeeId: true } } } });
  if (!s) throw new DomainError("Товлосон мэдэгдэл олдсонгүй.");
  const where: Record<string, unknown> = { id: { in: s.recipients.map((r) => r.employeeId) }, isActive: true, employmentStatus: "ACTIVE", notificationsEnabled: true, ...(s.channel === "TIMELY" ? { timelyEmployeeId: { not: null } } : {}) };
  const ids = (await prisma.employee.findMany({ where, select: { id: true } })).map((e) => e.id);
  const batchId = `SCHEDNOW:${s.id}:${now.getTime()}`;
  const count = await enqueue(prisma, ids.map((employeeId) => ({
    event: "SCHEDULED" as const, employeeId, dedupeKey: `${batchId}:${employeeId}`, source: "MANUAL" as const, title: s.title, body: s.body, batchId,
    scheduleId: s.id, createdById: actor.id, channel: isChannel(s.channel) ? s.channel : "TIMELY", link: s.link, category: s.category ?? "SCHEDULED",
  })));
  await audit(actor.id, "SCHEDULE_RUN_NOW", "SCHEDULE", id, { recipients: count });
  kickDispatcher();
  return count;
}

/** People + reach information for the Notification Center composer. */
export async function composerAudience(actor: Actor) {
  const [people, timely] = await Promise.all([pickerPeople(actor, "push"), pickerPeople(actor, "notify")]);
  const ids = people.map((p) => p.id);
  const [subs, roleRows] = await Promise.all([
    prisma.pushSubscription.groupBy({ by: ["employeeId"], where: { isActive: true, employeeId: { in: ids } } }),
    prisma.employeeRole.findMany({ where: { employeeId: { in: ids } }, select: { employeeId: true, role: { select: { code: true } } } }),
  ]);
  const roleMembers: Record<string, string[]> = {};
  for (const r of roleRows) (roleMembers[r.role.code] ??= []).push(r.employeeId);
  return {
    people,
    audience: { timelyIds: timely.map((p) => p.id), pushIds: subs.map((s) => s.employeeId), roleMembers, pushEnabled: pushConfig().enabled },
  };
}
