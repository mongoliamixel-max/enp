<?php

declare(strict_types=1);

namespace App\Notifications;

use App\Integrations\Timely\Service as Timely;
use App\Push\WebPush;
use App\Security\RateLimiter;
use App\Support\Clock;
use App\Support\Db;
use App\Support\IntegrationLog;
use App\Support\Locks;
use App\Support\Settings;
use App\Support\Uuid;

/**
 * Outbox delivery (port of dispatchNotifications / applyResult / saveQuota in
 * src/server/notifications/outbox.ts):
 *   * rows with identical title/body are sent as ONE request (many workerIds);
 *   * every batch has a stable Idempotency-Key, so retries never duplicate;
 *   * 400/422 are permanent; 401/403 pause the queue; 409 waits; 429 waits for
 *     Retry-After; 5xx/network back off.
 * Runs under the shared job_locks lock "notification-dispatch", so a web
 * request (after-response kick), the cron runner and the old Node runner never
 * send the same rows twice. Timely accepting a request does NOT mean it was read.
 */
final class Dispatcher
{
    private const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];
    private const LOCK_MS = 2 * 60_000;
    private const MAX_REQUESTS_PER_MINUTE = 15; // documented limit is 20/min per key
    private const BATCH_MAX = 1000;
    public const LOCK = 'notification-dispatch';

    public static function run(?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $report = ['sent' => 0, 'simulated' => 0, 'skipped' => 0, 'cancelled' => 0, 'failed' => 0, 'requeued' => 0, 'batches' => 0, 'paused' => null];
        $r = Locks::with(self::LOCK, self::LOCK_MS + 60_000, function () use ($now, &$report) {
            self::dispatchLocked($now, $report);
            $later = Clock::now() > $now ? Clock::now() : $now;
            $report['push'] = WebPush::dispatch($later); // independent of Timely pauses/quotas
            return true;
        });
        if ($r === null) {
            $report['paused'] = 'LOCKED';
        }
        return $report;
    }

    private static function finish(string $id, string $status, string $note): void
    {
        Db::update('notifications', ['status' => $status, 'statusNote' => $note, 'nextAttemptAt' => null, 'lockedUntil' => null], ['id' => $id], true);
    }

    private static function setMany(array $ids, array $data, string $extraSql = ''): void
    {
        if (!$ids) {
            return;
        }
        $sets = [];
        $p = [];
        foreach ($data as $c => $v) {
            $sets[] = "`$c` = ?";
            $p[] = $v;
        }
        $sets[] = 'updatedAt = ?';
        $p[] = Clock::db();
        if ($extraSql !== '') {
            $sets[] = $extraSql;
        }
        Db::run('UPDATE notifications SET ' . implode(', ', $sets) . ' WHERE id IN (' . Db::in($ids) . ')', array_merge($p, $ids));
    }

    private static function dispatchLocked(\DateTimeImmutable $now, array &$report): void
    {
        $nowDb = Clock::db($now);
        // Crash recovery: a batch left SENDING goes back to the queue with its key.
        Db::run("UPDATE notifications SET status = 'QUEUED', lockedUntil = NULL, updatedAt = ? WHERE channel = 'TIMELY' AND status = 'SENDING' AND lockedUntil < ?", [Clock::db(), $nowDb]);
        $due = Db::all(
            "SELECT n.*, e.isActive AS eActive, e.employmentStatus AS eStatus, e.timelyEmployeeId AS eWorker, e.notificationsEnabled AS eNotify
             FROM notifications n JOIN employees e ON e.id = n.employeeId
             WHERE n.channel = 'TIMELY' AND n.status = 'QUEUED' AND (n.nextAttemptAt IS NULL OR n.nextAttemptAt <= ?)
             ORDER BY n.createdAt ASC LIMIT 500",
            [$nowDb],
        );
        if (!$due) {
            return;
        }
        $live = Timely::notificationsLive();
        $settings = Settings::all();
        $testMode = $settings['timely.notifyTestMode'] !== 'false';
        $allow = array_flip(Settings::allowlist());

        $sendable = [];
        foreach ($due as $n) {
            if (!$n['eActive'] || $n['eStatus'] !== 'ACTIVE') {
                self::finish($n['id'], 'CANCELLED', 'Ажилтны хандалт хаагдсан тул цуцалсан');
                $report['cancelled']++;
            } elseif (!$n['eNotify'] && $n['source'] !== 'TEST') {
                self::finish($n['id'], 'SKIPPED', 'Ажилтанд мэдэгдэл илгээхгүй гэж тохируулсан');
                $report['skipped']++;
            } elseif (!$n['eWorker'] || !preg_match('/^\d+$/', $n['eWorker'])) {
                self::finish($n['id'], 'SKIPPED', 'Ажилтан Timely-тэй холбогдоогүй');
                $report['skipped']++;
            } elseif (!$live) {
                Db::update('notifications', ['status' => 'SIMULATED', 'isSimulated' => 1, 'statusNote' => 'Туршилтын горим — Timely руу илгээгээгүй', 'sentAt' => $nowDb, 'nextAttemptAt' => null], ['id' => $n['id']], true);
                $report['simulated']++;
            } elseif ($testMode && !isset($allow[$n['employeeId']])) {
                self::finish($n['id'], 'SKIPPED', 'Туршилтын горим: зөвшөөрөгдсөн жагсаалтад ороогүй');
                $report['skipped']++;
            } else {
                $sendable[] = $n;
            }
        }
        if (!$sendable) {
            return;
        }
        $pausedUntil = $settings['timely.notifyPausedUntil'] !== '' ? new \DateTimeImmutable($settings['timely.notifyPausedUntil']) : null;
        if ($pausedUntil && $pausedUntil > $now) {
            $report['paused'] = $settings['timely.notifyPauseReason'] ?: 'PAUSED';
            return;
        }
        // Existing batches keep their members and key; new rows are grouped by text.
        $batches = [];
        $byText = [];
        foreach ($sendable as $n) {
            if ($n['sendBatchId']) {
                $batches[$n['sendBatchId']][] = $n;
            } else {
                $byText[$n['title'] . "\0" . $n['body']][] = $n;
            }
        }
        foreach ($byText as $list) {
            foreach (array_chunk($list, self::BATCH_MAX) as $chunk) {
                $id = Uuid::v4();
                self::setMany(array_column($chunk, 'id'), ['sendBatchId' => $id, 'idempotencyKey' => "mixel-$id"]);
                $batches[$id] = array_map(fn ($c) => ['sendBatchId' => $id, 'idempotencyKey' => "mixel-$id"] + $c, $chunk);
            }
        }
        foreach ($batches as $batchId => $rows) {
            if (!RateLimiter::hit('timely-notification-send', self::MAX_REQUESTS_PER_MINUTE, 60_000)) {
                break; // the rest waits for the next tick
            }
            $report['batches']++;
            $ids = array_column($rows, 'id');
            self::setMany($ids, ['status' => 'SENDING', 'lockedUntil' => Clock::db($now->modify('+' . self::LOCK_MS . ' milliseconds'))], 'attempts = attempts + 1');
            $attempts = max(array_map(fn ($r) => (int) $r['attempts'], $rows)) + 1;
            try {
                $result = Timely::send([
                    'title' => $rows[0]['title'], 'body' => $rows[0]['body'],
                    'workerIds' => array_map(fn ($r) => (int) $r['eWorker'], $rows),
                    'idempotencyKey' => $rows[0]['idempotencyKey'] ?: "mixel-$batchId",
                ]);
            } catch (\Throwable $e) {
                // Configuration problems (missing key) behave like a transient error: retried later with the same key.
                $result = ['ok' => false, 'httpStatus' => null, 'kind' => 'network', 'message' => mb_substr($e->getMessage(), 0, 200)];
            }
            if (self::applyResult($rows, $result, $attempts, $now, $report)) {
                break;
            }
        }
    }

    /** Returns true when dispatching must stop for this tick. */
    private static function applyResult(array $rows, array $r, int $attempts, \DateTimeImmutable $now, array &$report): bool
    {
        $ids = array_column($rows, 'id');
        $nowIso = Clock::iso($now);
        if ($r['ok']) {
            $unmatched = array_flip($r['unmatchedWorkerIds']);
            $failedIds = array_column(array_filter($rows, fn ($x) => isset($unmatched[(int) $x['eWorker']])), 'id');
            $okIds = array_values(array_diff($ids, $failedIds));
            self::setMany($okIds, [
                'status' => 'SENT', 'httpStatus' => 200, 'providerId' => (string) $r['notificationId'], 'recipientCount' => $r['recipientCount'],
                'duplicate' => $r['duplicate'] ? 1 : 0, 'sentAt' => Clock::db($now), 'lockedUntil' => null, 'nextAttemptAt' => null,
                'statusNote' => $r['duplicate'] ? 'Давтан хүсэлт: Timely өмнө нь хүлээн авсан (дахин илгээгээгүй)' : 'Timely хүлээн авсан (уншсан эсэх тодорхойгүй)',
            ]);
            self::setMany($failedIds, ['status' => 'FAILED', 'httpStatus' => 200, 'retryable' => 0, 'lockedUntil' => null, 'nextAttemptAt' => null, 'statusNote' => 'Timely-д идэвхтэй ажилтан олдсонгүй']);
            $report['sent'] += count($okIds);
            $report['failed'] += count($failedIds);
            Settings::set('timely.lastApiSuccessAt', $nowIso);
            if (!empty($r['quota'])) {
                self::saveQuota($r['quota'], $now);
            }
            return false;
        }
        Settings::set('timely.lastApiErrorAt', $nowIso);
        Settings::set('timely.lastApiError', mb_substr('Мэдэгдэл: HTTP ' . ($r['httpStatus'] ?? '—') . ' ' . $r['message'], 0, 300));
        $fail = function (bool $retryable, string $note) use ($ids, $r, &$report) {
            self::setMany($ids, ['status' => 'FAILED', 'httpStatus' => $r['httpStatus'], 'retryable' => $retryable ? 1 : 0, 'lockedUntil' => null, 'nextAttemptAt' => null, 'statusNote' => mb_substr($note, 0, 300)]);
            $report['failed'] += count($ids);
        };
        $requeue = function (int $delayMs, bool $countAttempt, string $note) use ($ids, $r, $now, &$report) {
            self::setMany($ids, ['status' => 'QUEUED', 'httpStatus' => $r['httpStatus'], 'lockedUntil' => null, 'nextAttemptAt' => Clock::db($now->modify("+$delayMs milliseconds")), 'statusNote' => mb_substr($note, 0, 300)], $countAttempt ? '' : 'attempts = GREATEST(attempts - 1, 0)');
            $report['requeued'] += count($ids);
        };
        switch ($r['kind']) {
            case 'validation':
                $fail(false, "Timely хүсэлтийг хүлээж авсангүй (400): {$r['message']}");
                return false;
            case 'no_match':
                $fail(false, 'Timely-д идэвхтэй ажилтан олдсонгүй (422)');
                return false;
            case 'auth':
            case 'scope':
                $fail(true, $r['kind'] === 'auth' ? 'Timely API түлхүүр буруу/идэвхгүй (401)' : 'Түлхүүрт notification:send эрх алга (403)');
                self::pause($now->modify('+30 minutes'), 'AUTH');
                IntegrationLog::write('TIMELY', 'notifications', 'ERROR', 'Мэдэгдлийн дараалал түр зогслоо: нэвтрэлт/эрхийн алдаа', $r['httpStatus']);
                $report['paused'] = 'AUTH';
                return true;
            case 'conflict':
                $requeue(($r['retryAfterSec'] ?? 30) * 1000, false, 'Ижил түлхүүртэй хүсэлт боловсруулагдаж байна (409), дахин оролдоно');
                return false;
            case 'rate':
                $waitMs = max(5, $r['retryAfterSec'] ?? 60) * 1000;
                $requeue($waitMs, false, 'Timely хязгаарт хүрсэн (429), хүлээж байна');
                if (!empty($r['quota'])) {
                    self::saveQuota($r['quota'], $now);
                }
                self::pause($now->modify("+$waitMs milliseconds"), !empty($r['quota']) && $r['quota']['sends']['remaining'] <= 0 ? 'QUOTA' : 'RATE');
                $report['paused'] = 'RATE';
                return true;
            default:
                // network / 5xx / unexpected: safe to retry with the same Idempotency-Key
                if ($attempts >= Outbox::MAX_ATTEMPTS) {
                    $fail(true, 'Түр зуурын алдаа ' . Outbox::MAX_ATTEMPTS . " удаа давтагдсан: {$r['message']}");
                } else {
                    $requeue(self::BACKOFF_MS[min($attempts - 1, count(self::BACKOFF_MS) - 1)], true, "Түр зуурын алдаа, дахин оролдоно: {$r['message']}");
                }
                return false;
        }
    }

    private static function pause(\DateTimeImmutable $until, string $reason): void
    {
        Settings::set('timely.notifyPausedUntil', Clock::iso($until));
        Settings::set('timely.notifyPauseReason', $reason);
    }

    private static function saveQuota(array $q, \DateTimeImmutable $now): void
    {
        Settings::set('timely.quota', json_encode($q + ['at' => Clock::iso($now)], JSON_UNESCAPED_UNICODE));
        if ($q['sends']['remaining'] <= 0 && !empty($q['resetsAt'])) {
            try {
                $reset = new \DateTimeImmutable($q['resetsAt']);
            } catch (\Throwable) {
                return;
            }
            if ($reset > $now) {
                self::pause($reset, 'QUOTA');
                IntegrationLog::write('TIMELY', 'notifications', 'WARN', 'Өдрийн мэдэгдлийн квот дууслаа. ' . Clock::iso($reset) . ' хүртэл илгээхгүй.');
            }
        }
    }

    /**
     * After-response delivery for a web request that queued notifications
     * (replaces Node's setTimeout kick): finish the HTTP response first, then
     * dispatch under the same lock. Without fastcgi/litespeed finish support the
     * cron runner delivers on its next tick.
     */
    public static function afterResponse(): void
    {
        if (!Outbox::takeKick()) {
            return;
        }
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        } elseif (function_exists('litespeed_finish_request')) {
            litespeed_finish_request();
        } else {
            return; // cron delivers
        }
        ignore_user_abort(true);
        @set_time_limit(90);
        try {
            self::run();
        } catch (\Throwable $e) {
            error_log('[outbox] ' . \App\Support\Redact::text($e->getMessage()));
        }
    }
}
