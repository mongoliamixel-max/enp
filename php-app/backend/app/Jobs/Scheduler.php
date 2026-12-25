<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Automation\Attendance;
use App\Automation\Compliance;
use App\Btgt\Sync as BtgtSync;
use App\Integrations\Timely\Sync as TimelySync;
use App\Notifications\Dispatcher;
use App\Notifications\Outbox;
use App\Notifications\Schedules;
use App\Support\Clock;
use App\Support\Db;
use App\Support\IntegrationLog;
use App\Support\Locks;
use App\Support\Settings;

/**
 * Background jobs (port of src/server/scheduler.ts). Production trigger: a
 * cPanel Cron Job running `php private/cron/jobs.php` every 5 minutes.
 *
 * One run, under the database lock "scheduler" (shared with the old Node
 * runner, so the two can never overlap): scheduled notifications → employee
 * sync (when due) → attendance reminders → (unsupported) Timely request
 * automation → BTGT sales sync → task deadline reminders → outbox delivery.
 * Every step is independent. A dry run writes nothing except the run record
 * and sends nothing. Each run is bounded (no loops waiting for work).
 */
final class Scheduler
{
    public const LOCK = 'scheduler';
    private const TTL_MS = 10 * 60_000;

    /** Queue "due soon" and "overdue" reminders once per assignment and due time. */
    public static function queueDeadlineReminders(?\DateTimeImmutable $now = null): int
    {
        $now ??= Clock::now();
        $windowMs = Settings::int(Settings::get('notify.dueSoonHours'), 24, 1, 168) * 3_600_000;
        $limit = $now->modify("+$windowMs milliseconds");
        $rows = Db::all(
            "SELECT a.id, a.employeeId, a.dueAt, a.createdAt, a.taskId FROM task_assignees a
             JOIN tasks t ON t.id = a.taskId JOIN employees e ON e.id = a.employeeId
             WHERE a.status IN ('NEW','ACCEPTED','IN_PROGRESS') AND a.dueAt IS NOT NULL AND a.dueAt <= ? AND t.status = 'ACTIVE' AND e.isActive = 1
             LIMIT 2000",
            [Clock::db($limit)],
        );
        $items = [];
        $nowMs = Clock::ms($now);
        foreach ($rows as $r) {
            $due = Clock::ms(Clock::fromDb($r['dueAt']));
            if ($due <= $nowMs) {
                $items[] = ['event' => 'TASK_OVERDUE', 'employeeId' => $r['employeeId'], 'dedupeKey' => "TASK_OVERDUE:{$r['id']}:$due", 'entityType' => 'TASK', 'entityId' => $r['taskId']];
            } elseif (Clock::ms(Clock::fromDb($r['createdAt'])) < $due - $windowMs) {
                $items[] = ['event' => 'TASK_DUE_SOON', 'employeeId' => $r['employeeId'], 'dedupeKey' => "TASK_DUE_SOON:{$r['id']}:$due", 'entityType' => 'TASK', 'entityId' => $r['taskId']];
            }
        }
        return Db::transaction(fn () => Outbox::enqueue($items));
    }

    private static function step(array &$steps, array &$errors, string $name, callable $fn): void
    {
        try {
            $steps[$name] = $fn();
        } catch (\Throwable $e) {
            $steps[$name] = ['error' => mb_substr($e->getMessage(), 0, 300)];
            $errors[] = $name;
            error_log("[jobs] $name: " . \App\Support\Redact::text($e->getMessage()));
        }
    }

    /** @return array{status:string,runId:string,steps:array} */
    public static function run(string $trigger = 'CRON', bool $dryRun = false, ?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $lock = Locks::acquire(self::LOCK, self::TTL_MS, $now);
        if (!$lock) {
            $id = Db::insert('job_runs', [
                'job' => 'SCHEDULER', 'trigger' => $trigger, 'dryRun' => $dryRun ? 1 : 0, 'status' => 'LOCKED',
                'summary' => json_encode(['message' => 'Өөр ажил явагдаж байна (давхар ажиллахгүй).'], JSON_UNESCAPED_UNICODE),
                'startedAt' => Clock::db(), 'finishedAt' => Clock::db(),
            ]);
            return ['status' => 'LOCKED', 'runId' => $id, 'steps' => []];
        }
        $runId = Db::insert('job_runs', ['job' => 'SCHEDULER', 'trigger' => $trigger, 'dryRun' => $dryRun ? 1 : 0, 'status' => 'RUNNING', 'startedAt' => Clock::db()]);
        $steps = [];
        $errors = [];
        try {
            self::step($steps, $errors, 'scheduledNotifications', fn () => Schedules::processDue($now, $dryRun));
            self::step($steps, $errors, 'employeeSync', function () use ($now, $dryRun) {
                if (!TimelySync::autoDue($now)) {
                    return ['skipped' => 'Хугацаа болоогүй эсвэл автомат синк идэвхгүй'];
                }
                if ($dryRun) {
                    return ['wouldRun' => true];
                }
                $r = TimelySync::run(null, $now);
                return array_intersect_key($r, array_flip(['ok', 'complete', 'fetched', 'created', 'deactivated', 'held', 'message']));
            });
            foreach (Attendance::RULES as $key) {
                self::step($steps, $errors, $key, function () use ($key, $now, $dryRun) {
                    $summary = Attendance::run($key, $now, ['dryRun' => $dryRun]);
                    // Store a run on the card only when something was evaluated (not every 5-minute tick).
                    if (!$dryRun && (!empty($summary['stage']) || $summary['status'] === 'ERROR')) {
                        Attendance::recordRun($key, $summary, $now);
                    }
                    return $summary;
                });
            }
            self::step($steps, $errors, 'attendanceCompliance', fn () => Compliance::scheduled($now, $dryRun));
            self::step($steps, $errors, 'TIMELY_REQUEST_NEW', fn () => ['status' => 'SKIPPED', 'reason' => 'Timely OpenAPI хүсэлтийн жагсаалт, батлах хүнийг өгдөггүй']);
            self::step($steps, $errors, 'btgtSync', fn () => BtgtSync::scheduled($now, $dryRun));
            self::step($steps, $errors, 'deadlineReminders', fn () => $dryRun ? ['skipped' => 'dry-run'] : ['queued' => self::queueDeadlineReminders($now)]);
            self::step($steps, $errors, 'outbox', fn () => $dryRun ? ['skipped' => 'dry-run'] : Dispatcher::run(Clock::now()));
            $status = !$errors ? 'SUCCESS' : (count($errors) >= 5 ? 'FAILED' : 'PARTIAL');
            Db::update('job_runs', ['status' => $status, 'summary' => mb_substr(json_encode($steps, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR), 0, 60_000), 'finishedAt' => Clock::db()], ['id' => $runId]);
            if ($errors) {
                IntegrationLog::write('SYSTEM', 'jobs', 'ERROR', 'Товлосон ажлын алхам амжилтгүй: ' . implode(', ', $errors));
            }
            return ['status' => $status, 'runId' => $runId, 'steps' => $steps];
        } catch (\Throwable $e) {
            try {
                Db::update('job_runs', ['status' => 'FAILED', 'summary' => json_encode(['error' => $e->getMessage()], JSON_UNESCAPED_UNICODE), 'finishedAt' => Clock::db()], ['id' => $runId]);
            } catch (\Throwable) {
            }
            throw $e;
        } finally {
            try {
                Locks::release($lock);
            } catch (\Throwable) {
            }
        }
    }

    /** Keep the run history small (older than 30 days). */
    public static function pruneRuns(?\DateTimeImmutable $now = null): int
    {
        $now ??= Clock::now();
        return Db::run('DELETE FROM job_runs WHERE startedAt < ?', [Clock::db($now->modify('-30 days'))])->rowCount();
    }
}
