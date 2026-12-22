// Background jobs (in-process, every 30 s): deliver the notification outbox,
// queue deadline reminders, run the optional automatic employee sync.
// For serverless hosting set SCHEDULER_ENABLED=false and call POST /api/cron/run.
import { prisma } from "@/server/db";
import { dispatchNotifications } from "@/server/notifications/outbox";
import { enqueue } from "@/server/notifications/outbox";
import { getSettings, intSetting } from "@/server/settings";
import { syncAllowed, syncEmployees } from "@/server/timely/sync";
import { OPEN_STATUSES } from "@/lib/constants";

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

export async function maybeAutoSync(now = new Date()) {
  const s = await getSettings();
  if (s["sync.autoEnabled"] !== "true" || !syncAllowed().ok) return null;
  const hours = intSetting(s["sync.intervalHours"], 24, 1, 168);
  const last = await prisma.syncRun.findFirst({ orderBy: { startedAt: "desc" } });
  if (last && last.startedAt.getTime() > now.getTime() - hours * 3600_000) return null;
  return syncEmployees(null, now);
}

export async function runScheduledJobs(now = new Date()) {
  const reminders = await queueDeadlineReminders(now);
  const sync = await maybeAutoSync(now);
  const outbox = await dispatchNotifications(now);
  return { reminders, sync: sync ? { ok: sync.ok, complete: sync.complete } : null, outbox };
}

let started = false;
let busy = false;

export function startScheduler() {
  if (started || process.env.SCHEDULER_ENABLED === "false" || process.env.VITEST) return;
  started = true;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runScheduledJobs();
    } catch (e) {
      console.error("[scheduler]", e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }, 30_000);
  console.log("[scheduler] started (30s)");
}
