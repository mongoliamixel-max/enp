// Background jobs. Production trigger: a cPanel Cron Job running
// `npm run jobs:run` (scripts/jobs-run.ts) every few minutes — it does NOT
// depend on anyone visiting the site.
//
// One run, under a database lock (overlapping cron runs simply exit):
//   1. lock  2. load rules  3. scheduled notifications  4. employee sync (when
//   due)  5. attendance reminders  6. new Timely requests (unsupported →
//   recorded as skipped)  7. task deadline reminders  8. deliver the outbox
//   9. store the result  10. release the lock.
// Every step is independent: one failing step does not stop the others.
// A dry run (--dry-run) reads and calculates but writes nothing except the
// run record and sends nothing.
import { prisma } from "@/server/db";
import { acquireLock, releaseLock } from "@/server/locks";
import { dispatchNotifications, enqueue } from "@/server/notifications/outbox";
import { processDueSchedules } from "@/server/notifications/schedules";
import { getSettings, intSetting } from "@/server/settings";
import { autoSyncDue, syncEmployees } from "@/server/timely/sync";
import { ATTENDANCE_RULES, recordRuleRun, runAttendanceRule } from "@/server/automation/attendance";
import { requestAutomationSupported } from "@/server/timely/service";
import { logIntegration } from "@/server/integration-log";
import { scheduledBtgtSync } from "@/server/btgt/sync";
import { OPEN_STATUSES } from "@/lib/constants";

const SCHEDULER_LOCK = "scheduler";
const SCHEDULER_TTL_MS = 10 * 60_000;

/** Queue "due soon" and "overdue" reminders once per assignment and due time. */
export async function queueDeadlineReminders(now = new Date()) {
  const s = await getSettings();
  const windowMs = intSetting(s["notify.dueSoonHours"], 24, 1, 168) * 3600_000;
  const rows = await prisma.taskAssignee.findMany({
    where: {
      status: { in: [...OPEN_STATUSES] },
      dueAt: { not: null, lte: new Date(now.getTime() + windowMs) },
      task: { status: "ACTIVE" },
      employee: { isActive: true },
    },
    select: { id: true, employeeId: true, dueAt: true, createdAt: true, taskId: true },
    take: 2000,
  });
  const items = [];
  for (const r of rows) {
    const due = r.dueAt!;
    if (due <= now) {
      items.push({ event: "TASK_OVERDUE" as const, employeeId: r.employeeId, dedupeKey: `TASK_OVERDUE:${r.id}:${due.getTime()}`, entityType: "TASK", entityId: r.taskId });
    } else if (r.createdAt.getTime() < due.getTime() - windowMs) {
      // Only if the task was assigned before the reminder window started (no double ping right after assignment).
      items.push({ event: "TASK_DUE_SOON" as const, employeeId: r.employeeId, dedupeKey: `TASK_DUE_SOON:${r.id}:${due.getTime()}`, entityType: "TASK", entityId: r.taskId });
    }
  }
  return enqueue(prisma, items);
}

export type JobOptions = { trigger?: "CRON" | "MANUAL" | "WEB"; dryRun?: boolean; now?: Date };
export type JobResult = { status: "SUCCESS" | "PARTIAL" | "FAILED" | "LOCKED"; runId: string; steps: Record<string, unknown> };

async function step(steps: Record<string, unknown>, errors: string[], name: string, fn: () => Promise<unknown>) {
  try {
    steps[name] = await fn();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    steps[name] = { error: msg.slice(0, 300) };
    errors.push(name);
    console.error(`[jobs] ${name}:`, msg);
  }
}

export async function runJobs(opts: JobOptions = {}): Promise<JobResult> {
  const now = opts.now ?? new Date();
  const trigger = opts.trigger ?? "CRON";
  const dryRun = Boolean(opts.dryRun);
  const lock = await acquireLock(SCHEDULER_LOCK, SCHEDULER_TTL_MS, now);
  if (!lock) {
    const r = await prisma.jobRun.create({ data: { job: "SCHEDULER", trigger, dryRun, status: "LOCKED", summary: JSON.stringify({ message: "Өөр ажил явагдаж байна (давхар ажиллахгүй)." }), finishedAt: new Date() } });
    return { status: "LOCKED", runId: r.id, steps: {} };
  }
  const run = await prisma.jobRun.create({ data: { job: "SCHEDULER", trigger, dryRun } });
  const steps: Record<string, unknown> = {};
  const errors: string[] = [];
  try {
    await step(steps, errors, "scheduledNotifications", () => processDueSchedules(now, { dryRun }));
    await step(steps, errors, "employeeSync", async () => {
      if (!(await autoSyncDue(now))) return { skipped: "Хугацаа болоогүй эсвэл автомат синк идэвхгүй" };
      if (dryRun) return { wouldRun: true };
      const r = await syncEmployees(null, now);
      return { ok: r.ok, complete: r.complete, fetched: r.fetched, created: r.created, deactivated: r.deactivated, held: r.held, message: r.message };
    });
    for (const key of ATTENDANCE_RULES) {
      await step(steps, errors, key, async () => {
        const summary = await runAttendanceRule(key, now, { dryRun });
        // Store a run on the card only when something was evaluated (not every 5-minute tick).
        if (!dryRun && (summary.stage || summary.status === "ERROR")) await recordRuleRun(key, summary, summary, now);
        return summary;
      });
    }
    await step(steps, errors, "TIMELY_REQUEST_NEW", async () => {
      if (!requestAutomationSupported()) return { status: "SKIPPED", reason: "Timely OpenAPI хүсэлтийн жагсаалт, батлах хүнийг өгдөггүй" };
      return { status: "SKIPPED" };
    });
    // BTGT sales sync: its own lock and a bounded number of upstream requests per run.
    await step(steps, errors, "btgtSync", () => scheduledBtgtSync(now, { dryRun, continuous: trigger === "WEB" }));
    await step(steps, errors, "deadlineReminders", async () => (dryRun ? { skipped: "dry-run" } : { queued: await queueDeadlineReminders(now) }));
    await step(steps, errors, "outbox", async () => (dryRun ? { skipped: "dry-run" } : dispatchNotifications(new Date())));
    const status = errors.length === 0 ? "SUCCESS" : errors.length >= 5 ? "FAILED" : "PARTIAL";
    await prisma.jobRun.update({ where: { id: run.id }, data: { status, summary: JSON.stringify(steps).slice(0, 60_000), finishedAt: new Date() } });
    if (errors.length) await logIntegration({ integration: "SYSTEM", operation: "jobs", level: "ERROR", message: `Товлосон ажлын алхам амжилтгүй: ${errors.join(", ")}` });
    return { status, runId: run.id, steps };
  } catch (e) {
    await prisma.jobRun.update({ where: { id: run.id }, data: { status: "FAILED", summary: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), finishedAt: new Date() } }).catch(() => {});
    throw e;
  } finally {
    await releaseLock(lock).catch(() => {});
  }
}

/** Keep the run history small (older than 30 days). */
export async function pruneJobRuns(now = new Date()) {
  await prisma.jobRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - 30 * 86400_000) } } });
}

// Optional in-process trigger (SCHEDULER_ENABLED=true, e.g. local development).
// It uses the same lock, so it never overlaps with cron. In production the
// cPanel Cron Job is the reliable trigger: Passenger may stop idle processes.
let started = false;
export function startScheduler() {
  if (started || process.env.SCHEDULER_ENABLED !== "true" || process.env.VITEST) return;
  started = true;
  setInterval(() => {
    runJobs({ trigger: "WEB" }).catch((e) => console.error("[scheduler]", e instanceof Error ? e.message : e));
  }, 60_000);
  console.log("[scheduler] in-process trigger every 60 s (cron is still recommended)");
}
