// Automatic attendance reminders (missing check-in / missing check-out).
//
// Safety rules — a reminder is sent ONLY when every check passes:
//   1. the rule, TIMELY_AUTOMATION_ENABLED and (live mode) the attendance:read
//      scope plus a successful "Ирцийн мэдээлэл шалгах" are in place;
//   2. today is a configured workday and not an administrator-listed
//      non-working date (Asia/Ulaanbaatar);
//   3. we are inside the stage's time window (a late cron run never sends an
//      obsolete reminder);
//   4. the employee is active, employed, linked to Timely, eligible for
//      notifications and inside the rule's scope;
//   5. FRESH attendance for today was read from the documented
//      GET /employees/attendance endpoint;
//   6. the day has no request of any kind (possible leave / absence) and its
//      request data is readable — otherwise the employee is skipped;
//   7. the required clock time is still missing (check-out also needs a
//      check-in, otherwise the person may simply be absent);
//   8. stage 2 only follows a stage 1 reminder for the same day, and is
//      skipped if the time was recorded in between;
//   9. a database unique key (rule, employee, day, stage) makes a second
//      reminder impossible, even after restarts or overlapping runs.
// A failed or rate-limited API call NEVER counts as missing attendance.
import { prisma } from "@/server/db";
import { isUniqueViolation } from "@/server/audit";
import { timelyEnv, showTestAccounts } from "@/server/env";
import { getSettings, intSetting, jsonList } from "@/server/settings";
import { enqueue } from "@/server/notifications/outbox";
import { isMock, hasScope, timelyAttendance } from "@/server/timely/service";
import { TimelyError, type TimelyAttendanceDay } from "@/server/timely/client";
import { ubDate, ubDayKey, ubParts } from "@/lib/format";

export const ATTENDANCE_RULES = ["ATTENDANCE_CHECK_IN", "ATTENDANCE_CHECK_OUT"] as const;
export type AttendanceRuleKey = (typeof ATTENDANCE_RULES)[number];

export type RuleConfig = {
  key: string;
  enabled: boolean;
  firstTime: string | null;
  secondTime: string | null;
  weekdays: string;
  scope: string;
  departmentIds: string | null;
  employeeIds: string | null;
  title1: string;
  body1: string;
  title2: string | null;
  body2: string | null;
};

export type AttendanceSummary = {
  rule: AttendanceRuleKey;
  status: "OK" | "SKIPPED" | "ERROR";
  reason?: string;
  date?: string;
  stage?: 1 | 2;
  candidates: number;
  reminded: number;
  skipped: Record<string, number>;
  apiCalls: number;
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAX_CALLS_PER_RUN = 400;
const CONCURRENCY = 2;

export function parseWeekdays(v: string | null | undefined): Set<number> {
  return new Set((v ?? "").split(",").map((x) => parseInt(x, 10)).filter((n) => n >= 0 && n <= 6));
}

function atTime(day: string, hhmm: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return ubDate(y, m, d, hh, mm);
}

/** Which stage (if any) may run now. Stage 1 never runs once stage 2's time has come. */
export function dueStage(rule: Pick<RuleConfig, "firstTime" | "secondTime">, now: Date, windowMinutes: number): { stage: 1 | 2; at: Date } | null {
  if (!rule.firstTime || !TIME_RE.test(rule.firstTime)) return null;
  const day = ubDayKey(now);
  const t1 = atTime(day, rule.firstTime);
  const t2 = rule.secondTime && TIME_RE.test(rule.secondTime) ? atTime(day, rule.secondTime) : null;
  const win = windowMinutes * 60_000;
  if (t2 && t2 > t1 && now >= t2 && now.getTime() < t2.getTime() + win) return { stage: 2, at: t2 };
  const end1 = Math.min(t1.getTime() + win, t2 && t2 > t1 ? t2.getTime() : Infinity);
  if (now >= t1 && now.getTime() < end1) return { stage: 1, at: t1 };
  return null;
}

/** Pure decision for one employee-day. Returns null to remind, or a skip reason. */
export function decide(rule: AttendanceRuleKey, day: TimelyAttendanceDay | undefined): string | null {
  if (!day) return "NO_DATA";
  if (day.requests === "unknown") return "REQUESTS_UNREADABLE";
  if (day.requests === "present") return "HAS_REQUEST";
  if (rule === "ATTENDANCE_CHECK_IN") return day.clockIn ? "RECORDED" : null;
  if (!day.clockIn) return "NO_CHECK_IN";
  return day.clockOut ? "RECORDED" : null;
}

/** Outcomes that are final for the day (stored, so later runs do not ask Timely again). */
const FINAL = new Set(["RECORDED", "HAS_REQUEST", "NO_CHECK_IN"]);

async function inScopeEmployees(rule: RuleConfig) {
  const where: Record<string, unknown> = {
    isActive: true,
    employmentStatus: "ACTIVE",
    notificationsEnabled: true,
    timelyEmployeeId: { not: null },
  };
  // In mock mode the labelled mock employees are the only Timely-linked data.
  if (!showTestAccounts() && !isMock()) {
    where.isTestParticipant = false;
    where.dataSource = { notIn: ["MOCK", "TEST"] };
  }
  if (rule.scope === "DEPARTMENTS") where.departmentId = { in: jsonList(rule.departmentIds) };
  if (rule.scope === "EMPLOYEES") where.id = { in: jsonList(rule.employeeIds) };
  return prisma.employee.findMany({ where, select: { id: true, timelyEmployeeId: true } });
}

/** Preconditions that do not depend on the clock. Returns a Mongolian reason when the rule cannot run. */
export async function attendancePreconditions(rule: RuleConfig, preview = false): Promise<string | null> {
  if (!preview && !rule.enabled) return "Автоматжуулалт идэвхгүй";
  if (!preview && !timelyEnv().automationEnabled) return "Сервер дээр TIMELY_AUTOMATION_ENABLED=false";
  if (!isMock()) {
    if (!(await hasScope("attendance:read"))) return "Timely түлхүүрт attendance:read эрх алга";
    const s = await getSettings();
    try {
      const check = JSON.parse(s["timely.attendanceCheck"] || "null") as { ok?: boolean } | null;
      if (!check?.ok) return "«Ирцийн мэдээлэл шалгах» амжилттай болоогүй байна";
    } catch {
      return "«Ирцийн мэдээлэл шалгах» амжилттай болоогүй байна";
    }
  }
  return null;
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

export async function runAttendanceRule(key: AttendanceRuleKey, now = new Date(), opts: { dryRun?: boolean; forceStage?: 1 | 2; ignoreEnabled?: boolean } = {}): Promise<AttendanceSummary> {
  // forceStage / ignoreEnabled are for the administrator's PREVIEW only and are refused without dryRun.
  if ((opts.forceStage || opts.ignoreEnabled) && !opts.dryRun) throw new Error("forceStage/ignoreEnabled require dryRun");
  const summary: AttendanceSummary = { rule: key, status: "SKIPPED", candidates: 0, reminded: 0, skipped: {}, apiCalls: 0 };
  const rule = (await prisma.automationRule.findUnique({ where: { key } })) as RuleConfig | null;
  if (!rule) return { ...summary, reason: "Тохиргоо олдсонгүй" };
  const blocked = await attendancePreconditions(rule, Boolean(opts.ignoreEnabled));
  if (blocked) return { ...summary, reason: blocked };

  const s = await getSettings();
  const date = ubDayKey(now);
  summary.date = date;
  if (!parseWeekdays(rule.weekdays).has(ubParts(now).weekday)) return { ...summary, reason: "Ажлын өдөр биш" };
  if (jsonList(s["attendance.nonWorkingDates"]).includes(date)) return { ...summary, reason: "Амралтын өдөр (тохиргоо)" };
  const due = opts.forceStage ? { stage: opts.forceStage, at: now } : dueStage(rule, now, intSetting(s["attendance.windowMinutes"], 60, 10, 240));
  if (!due) return { ...summary, reason: "Сануулгын цаг биш" };
  summary.stage = due.stage;
  const title = due.stage === 1 ? rule.title1 : rule.title2 || rule.title1;
  const body = due.stage === 1 ? rule.body1 : rule.body2 || rule.body1;

  const people = await inScopeEmployees(rule);
  const existing = await prisma.attendanceReminderEvent.findMany({
    where: { ruleKey: key, workDate: date, employeeId: { in: people.map((p) => p.id) } },
    select: { employeeId: true, stage: true, status: true },
  });
  const has = (id: string, stage: number) => existing.find((e) => e.employeeId === id && e.stage === stage);
  const candidates = people.filter((p) => {
    if (has(p.id, due.stage)) return false; // already handled for this stage
    if (due.stage === 2) return has(p.id, 1)?.status === "QUEUED"; // only after a real first reminder
    return true;
  });
  summary.candidates = candidates.length;
  const bump = (r: string): void => {
    summary.skipped[r] = (summary.skipped[r] ?? 0) + 1;
  };

  let abort: TimelyError | null = null;
  await pool(candidates, CONCURRENCY, async (p) => {
    if (abort) return bump("NOT_CHECKED");
    if (summary.apiCalls >= MAX_CALLS_PER_RUN) return bump("CALL_LIMIT");
    let day: TimelyAttendanceDay | undefined;
    try {
      summary.apiCalls++;
      const r = await timelyAttendance(Number(p.timelyEmployeeId), date);
      day = r.days.find((d) => d.date === date);
    } catch (e) {
      // Never treat an API failure as missing attendance.
      if (e instanceof TimelyError && ["auth", "scope", "rate", "config"].includes(e.kind)) abort = e;
      return bump(e instanceof TimelyError && e.kind === "not_found" ? "NOT_IN_TIMELY" : "API_ERROR");
    }
    const reason = decide(key, day);
    if (reason) {
      bump(reason);
      if (FINAL.has(reason) && !opts.dryRun) {
        await prisma.attendanceReminderEvent
          .create({ data: { ruleKey: key, employeeId: p.id, workDate: date, stage: due.stage, status: "SKIPPED", reason } })
          .catch((e) => {
            if (!isUniqueViolation(e)) throw e;
          });
      }
      return;
    }
    if (opts.dryRun) {
      summary.reminded++;
      return;
    }
    const dedupeKey = `ATT:${key}:${p.id}:${date}:${due.stage}`;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.attendanceReminderEvent.create({ data: { ruleKey: key, employeeId: p.id, workDate: date, stage: due.stage, status: "QUEUED", dedupeKey } });
        await enqueue(tx, [
          { event: key, employeeId: p.id, dedupeKey, source: "AUTOMATION", automationKey: key, title, body, batchId: `ATT:${key}:${date}:${due.stage}`, scheduledFor: due.at },
        ]);
      });
      summary.reminded++;
    } catch (e) {
      if (isUniqueViolation(e)) bump("ALREADY_SENT");
      else throw e;
    }
  });

  if (abort) {
    summary.status = "ERROR";
    summary.reason = (abort as TimelyError).message;
  } else summary.status = "OK";
  if (summary.apiCalls > 0 && !abort && summary.skipped.API_ERROR !== summary.apiCalls) {
    await prisma.systemSetting.upsert({
      where: { key: "timely.lastAttendanceAt" },
      create: { key: "timely.lastAttendanceAt", value: now.toISOString() },
      update: { value: now.toISOString() },
    });
  }
  return summary;
}

/** Store the result on the rule (counts only — no names) for the settings card. */
export async function recordRuleRun(key: string, s: { status: string; reason?: string }, summary: unknown, now: Date) {
  await prisma.automationRule.update({
    where: { key },
    data: { lastRunAt: now, lastRunStatus: s.status, lastRunSummary: JSON.stringify(summary).slice(0, 4000) },
  });
}

/** Next time a stage of this rule will be considered (for the settings card). */
export function nextRuleRun(rule: Pick<RuleConfig, "firstTime" | "secondTime" | "weekdays" | "enabled">, now: Date, nonWorking: string[]): Date | null {
  if (!rule.enabled || !rule.firstTime || !TIME_RE.test(rule.firstTime)) return null;
  const days = parseWeekdays(rule.weekdays);
  for (let i = 0; i < 14; i++) {
    const probe = new Date(now.getTime() + i * 86400_000);
    const day = ubDayKey(probe);
    if (!days.has(ubParts(probe).weekday) || nonWorking.includes(day)) continue;
    for (const t of [rule.firstTime, rule.secondTime]) {
      if (!t || !TIME_RE.test(t)) continue;
      const at = atTime(day, t);
      if (at > now) return at;
    }
  }
  return null;
}
