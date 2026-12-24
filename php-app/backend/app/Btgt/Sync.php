<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Clock;
use App\Support\Db;
use App\Support\IntegrationLog;
use App\Support\Locks;
use App\Support\Settings;
use App\Support\Uuid;

/**
 * BTGT synchronisation (src/server/btgt/sync.ts): a database-backed job queue
 * processed in short, cron-compatible batches (no persistent worker).
 *   create     -> one job + one SHIPMENT_LIST task per ≤7-day window
 *   runBatch   -> under the "btgt-sync" lock, at most BTGT_SYNC_BATCH_SIZE requests
 * Rate limits defer the whole job; failed tasks are retried with backoff and
 * then marked FAILED (the job ends PARTIAL). Interrupted tasks are picked up
 * again after their lease expires.
 */
final class Sync
{
    public const LOCK = 'btgt-sync';
    public const ACTIVE = ['PENDING', 'RUNNING'];
    public const MAX_ATTEMPTS = 3;
    public const WINDOW_DAYS = 7;
    private const TASK_LEASE_MS = 600_000;
    private const KIND_ORDER = ['SHIPMENT_LIST', 'SHIPMENT_DETAIL', 'INVOICE'];

    private static function addDays(string $d, int $n): string
    {
        return gmdate('Y-m-d', (int) strtotime($d . 'T00:00:00Z') + $n * 86400);
    }

    /** @return list<array{0:string,1:string}> */
    public static function dateWindows(string $from, string $to, int $size = self::WINDOW_DAYS): array
    {
        $out = [];
        for ($start = $from; $start <= $to; $start = self::addDays($start, $size)) {
            $end = self::addDays($start, $size - 1);
            $out[] = [$start, $end < $to ? $end : $to];
        }
        return $out;
    }

    public static function validateRange(string $from, string $to, ?string $today = null): ?string
    {
        $today ??= Clock::ubDay(Clock::now());
        $re = '/^\d{4}-\d{2}-\d{2}$/';
        if (!preg_match($re, $from) || !preg_match($re, $to) || strtotime($from . 'T00:00:00Z') === false || strtotime($to . 'T00:00:00Z') === false) {
            return 'Огноог YYYY-MM-DD хэлбэрээр оруулна уу.';
        }
        if (self::addDays($from, 0) !== $from || self::addDays($to, 0) !== $to) {
            return 'Огноо буруу байна.';
        }
        if ($from > $to) {
            return 'Эхлэх огноо дуусах огнооноос хойш байна.';
        }
        if ($to > $today) {
            return 'Ирээдүйн огноо сонгох боломжгүй.';
        }
        return null;
    }

    private static function activeJobId(?string $except = null): ?string
    {
        $sql = 'SELECT id FROM btgt_sync_jobs WHERE status IN (?, ?)' . ($except ? ' AND id <> ?' : '') . ' ORDER BY createdAt ASC LIMIT 1';
        $id = Db::value($sql, $except ? [...self::ACTIVE, $except] : self::ACTIVE);
        return $id ? (string) $id : null;
    }

    /** Create a job (returns immediately). Only one active job at a time. */
    public static function create(string $from, string $to, string $mode = 'MANUAL', ?string $actorId = null, ?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $problem = self::validateRange($from, $to, Clock::ubDay($now));
        if ($problem) {
            throw new SyncError($problem);
        }
        if (self::activeJobId()) {
            throw new SyncError('Өөр таталт явагдаж байна. Дуусах эсвэл цуцлахыг хүлээнэ үү.');
        }
        return Db::transaction(function () use ($from, $to, $mode, $actorId) {
            $ts = Clock::db();
            $id = Db::insert('btgt_sync_jobs', ['mode' => $mode, 'status' => 'PENDING', 'stage' => 'QUEUED', 'dateFrom' => $from, 'dateTo' => $to, 'createdById' => $actorId, 'createdAt' => $ts, 'updatedAt' => $ts]);
            foreach (self::dateWindows($from, $to) as [$a, $b]) {
                self::insertTask($id, 'SHIPMENT_LIST', "$a..$b");
            }
            return Db::one('SELECT * FROM btgt_sync_jobs WHERE id = ?', [$id]);
        });
    }

    /** INSERT IGNORE semantics (createMany skipDuplicates). Returns 1 when inserted. */
    private static function insertTask(string $jobId, string $kind, string $refId): int
    {
        $ts = Clock::db();
        return Db::run(
            'INSERT IGNORE INTO btgt_sync_tasks (id, jobId, kind, refId, status, attempts, nextAttemptAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
            [Uuid::v4(), $jobId, $kind, $refId, 'PENDING', $ts, $ts, $ts],
        )->rowCount();
    }

    public static function cancel(string $jobId): void
    {
        $job = Db::one('SELECT status FROM btgt_sync_jobs WHERE id = ?', [$jobId]);
        if (!$job || !in_array($job['status'], self::ACTIVE, true)) {
            throw new SyncError('Цуцлах боломжтой таталт олдсонгүй.');
        }
        self::finishCancelled($jobId);
    }

    private static function finishCancelled(string $jobId): void
    {
        Db::transaction(function () use ($jobId) {
            $ts = Clock::db();
            Db::run("UPDATE btgt_sync_tasks SET status = 'CANCELLED', updatedAt = ? WHERE jobId = ? AND status IN ('PENDING', 'RUNNING')", [$ts, $jobId]);
            Db::update('btgt_sync_jobs', ['status' => 'CANCELLED', 'cancelRequested' => 1, 'stage' => 'DONE', 'finishedAt' => $ts], ['id' => $jobId], true);
        });
    }

    /** Put FAILED tasks of a finished job back in the queue. */
    public static function retryFailed(string $jobId): int
    {
        if (self::activeJobId($jobId)) {
            throw new SyncError('Өөр таталт явагдаж байна.');
        }
        $failed = (int) Db::value("SELECT COUNT(*) FROM btgt_sync_tasks WHERE jobId = ? AND status = 'FAILED'", [$jobId]);
        if (!$failed) {
            throw new SyncError('Дахин оролдох алдаатай ажил алга.');
        }
        Db::transaction(function () use ($jobId) {
            $ts = Clock::db();
            Db::run("UPDATE btgt_sync_tasks SET status = 'PENDING', attempts = 0, nextAttemptAt = ?, lastError = NULL, updatedAt = ? WHERE jobId = ? AND status = 'FAILED'", [$ts, $ts, $jobId]);
            Db::update('btgt_sync_jobs', ['status' => 'RUNNING', 'finishedAt' => null, 'ordersFailed' => 0, 'lastError' => null], ['id' => $jobId], true);
        });
        return $failed;
    }

    private static function backoffMs(int $attempts): int
    {
        return 60_000 * 4 ** max(0, $attempts - 1); // 1, 4, 16 min
    }

    private static function short(\Throwable $e): string
    {
        if ($e instanceof ParseError || $e instanceof HttpError || $e instanceof UrlError || $e instanceof SessionExpiredError || $e instanceof LoginError || $e instanceof ConfigError) {
            return mb_substr($e->getMessage(), 0, 300);
        }
        return 'Тодорхойгүй алдаа';
    }

    private static function inMs(int $ms): string
    {
        return Clock::db(Clock::now()->modify(($ms >= 0 ? '+' : '') . $ms . ' milliseconds'));
    }

    /**
     * Process one batch of the active job. $source is injectable (tests);
     * by default a real Client with the encrypted session is used.
     * @return array{status:string,jobId?:string,jobStatus?:string,processed:int,requests:int,message:string}
     */
    public static function runBatch(?Source $source = null, ?int $maxRequests = null, ?\DateTimeImmutable $now = null): array
    {
        $env = Config::env();
        $r = Locks::with(self::LOCK, 15 * 60_000, fn () => self::runLocked($source, $maxRequests ?? $env['batchSize'], $now ?? Clock::now()));
        return $r ?? ['status' => 'LOCKED', 'processed' => 0, 'requests' => 0, 'message' => 'Өөр багц ажиллаж байна'];
    }

    private static function runLocked(?Source $source, int $maxRequests, \DateTimeImmutable $now): array
    {
        $job = Db::one('SELECT * FROM btgt_sync_jobs WHERE status IN (?, ?) ORDER BY createdAt ASC LIMIT 1', self::ACTIVE);
        if (!$job) {
            return ['status' => 'IDLE', 'processed' => 0, 'requests' => 0, 'message' => 'Хүлээгдэж буй таталт алга'];
        }
        $jobId = $job['id'];
        if ($job['cancelRequested']) {
            self::finishCancelled($jobId);
            return ['status' => 'STOPPED', 'jobId' => $jobId, 'jobStatus' => 'CANCELLED', 'processed' => 0, 'requests' => 0, 'message' => 'Цуцлагдсан'];
        }
        if ($job['status'] === 'PENDING') {
            Db::update('btgt_sync_jobs', ['status' => 'RUNNING', 'startedAt' => Clock::db($now)], ['id' => $jobId], true);
        }
        Db::run("UPDATE btgt_sync_tasks SET status = 'PENDING', updatedAt = ? WHERE jobId = ? AND status = 'RUNNING' AND startedAt < ?", [Clock::db(), $jobId, self::inMs(-self::TASK_LEASE_MS)]);

        if (!$source) {
            // Real upstream access only after an administrator connected successfully;
            // after a login failure the password is NOT retried (lockout risk).
            $status = Db::value("SELECT status FROM btgt_connection WHERE id = 'default'");
            if ($status !== 'CONNECTED') {
                return ['status' => 'STOPPED', 'jobId' => $jobId, 'jobStatus' => 'RUNNING', 'processed' => 0, 'requests' => 0,
                    'message' => $status === 'ERROR' ? 'BTGT холболт алдаатай: «Дахин холбох» дарна уу' : 'BTGT холбогдоогүй: «Холбох» дарна уу'];
            }
            $source = new Client();
        }
        $start = $source->requests();
        $processed = 0;
        $stop = null;
        $stopMessage = '';
        while ($source->requests() - $start < $maxRequests) {
            $task = self::nextTask($jobId);
            if (!$task) {
                break;
            }
            if (Db::value('SELECT cancelRequested FROM btgt_sync_jobs WHERE id = ?', [$jobId])) {
                self::finishCancelled($jobId);
                return ['status' => 'STOPPED', 'jobId' => $jobId, 'jobStatus' => 'CANCELLED', 'processed' => $processed, 'requests' => $source->requests() - $start, 'message' => 'Цуцлагдсан'];
            }
            Db::run("UPDATE btgt_sync_tasks SET status = 'RUNNING', startedAt = ?, attempts = attempts + 1, updatedAt = ? WHERE id = ?", [Clock::db(), Clock::db(), $task['id']]);
            Db::update('btgt_sync_jobs', ['stage' => match ($task['kind']) { 'SHIPMENT_LIST' => 'SHIPMENTS', 'SHIPMENT_DETAIL' => 'ORDERS', default => 'INVOICES' }], ['id' => $jobId], true);
            try {
                self::processTask($job, $task, $source);
                Db::update('btgt_sync_tasks', ['status' => 'DONE', 'lastError' => null], ['id' => $task['id']], true);
                $processed++;
            } catch (RateLimitError $e) {
                // Defer everything that is due: never hammer a rate-limited server.
                $until = self::inMs($e->retryAfterMs);
                Db::run("UPDATE btgt_sync_tasks SET status = 'PENDING', attempts = attempts - 1, nextAttemptAt = ?, lastError = ?, updatedAt = ? WHERE id = ?", [$until, $e->getMessage(), Clock::db(), $task['id']]);
                Db::run("UPDATE btgt_sync_tasks SET nextAttemptAt = ?, updatedAt = ? WHERE jobId = ? AND status = 'PENDING' AND nextAttemptAt < ?", [$until, Clock::db(), $jobId, $until]);
                $stop = 'DEFERRED';
                $stopMessage = 'Хязгаарт хүрсэн, ' . (int) ceil($e->retryAfterMs / 1000) . ' секундын дараа үргэлжилнэ';
                IntegrationLog::write('BTGT', $task['kind'], 'WARN', $stopMessage, $e->status);
                break;
            } catch (ConfigError | LoginError | SessionExpiredError $e) {
                $msg = self::short($e);
                Db::run("UPDATE btgt_sync_tasks SET status = 'PENDING', attempts = attempts - 1, nextAttemptAt = ?, lastError = ?, updatedAt = ? WHERE id = ?", [self::inMs(300_000), $msg, Clock::db(), $task['id']]);
                Db::update('btgt_sync_jobs', ['lastError' => $msg], ['id' => $jobId], true);
                Client::clearSession('ERROR', $msg);
                $stop = 'STOPPED';
                $stopMessage = $msg;
                IntegrationLog::write('BTGT', 'login', 'ERROR', $msg);
                break;
            } catch (\Throwable $e) {
                $attempts = (int) $task['attempts'] + 1;
                $final = $attempts >= self::MAX_ATTEMPTS || $e instanceof ParseError || $e instanceof UrlError || ($e instanceof HttpError && !$e->retryable);
                $msg = self::short($e);
                Db::update('btgt_sync_tasks', $final ? ['status' => 'FAILED', 'lastError' => $msg] : ['status' => 'PENDING', 'nextAttemptAt' => self::inMs(self::backoffMs($attempts)), 'lastError' => $msg], ['id' => $task['id']], true);
                if ($final) {
                    self::markFailed($jobId, $task);
                }
                IntegrationLog::write('BTGT', $task['kind'], $final ? 'ERROR' : 'WARN', $msg, $e instanceof HttpError ? $e->status : null, null, ['taskId' => $task['id'], 'attempts' => $attempts]);
                if (!($e instanceof ParseError || $e instanceof HttpError || $e instanceof UrlError)) {
                    error_log('[btgt-sync] Unexpected sync failure: ' . get_class($e));
                }
            }
        }
        $requests = $source->requests() - $start;
        Db::run('UPDATE btgt_sync_jobs SET requests = requests + ?, updatedAt = ? WHERE id = ?', [$requests, Clock::db(), $jobId]);
        $jobStatus = self::finishIfDone($jobId, $now);
        return [
            'status' => $stop ?? 'PROCESSED',
            'jobId' => $jobId,
            'jobStatus' => $jobStatus,
            'processed' => $processed,
            'requests' => $requests,
            'message' => $stopMessage ?: ($jobStatus === 'RUNNING' ? "$processed ажил гүйцэтгэлээ, үргэлжилнэ" : "Таталт дууслаа: $jobStatus"),
        ];
    }

    /** Due tasks by real time: lists first, then details, then invoices. */
    private static function nextTask(string $jobId): ?array
    {
        foreach (self::KIND_ORDER as $kind) {
            $t = Db::one("SELECT id, kind, refId, attempts FROM btgt_sync_tasks WHERE jobId = ? AND kind = ? AND status = 'PENDING' AND nextAttemptAt <= ? ORDER BY createdAt ASC LIMIT 1", [$jobId, $kind, self::inMs(1000)]);
            if ($t) {
                return $t;
            }
        }
        return null;
    }

    private static function processTask(array $job, array $task, Source $source): void
    {
        $jobId = $job['id'];
        if ($task['kind'] === 'SHIPMENT_LIST') {
            [$from, $to] = explode('..', $task['refId']);
            $shipments = Store::upsertShipments(Parse::shipmentList($source->shipmentList($from, $to)));
            // AUTO jobs skip shipments that are locked and already complete.
            $inserted = 0;
            foreach ($shipments as $s) {
                if ($s['detailPath'] && !($job['mode'] === 'AUTO' && $s['locked'] && $s['detailStatus'] === 'DONE')) {
                    $inserted += self::insertTask($jobId, 'SHIPMENT_DETAIL', $s['id']);
                }
            }
            Db::run('UPDATE btgt_sync_jobs SET shipmentsTotal = shipmentsTotal + ?, updatedAt = ? WHERE id = ?', [$inserted, Clock::db(), $jobId]);
            return;
        }
        if ($task['kind'] === 'SHIPMENT_DETAIL') {
            $shipment = Db::one('SELECT id, detailPath, shipDate FROM btgt_shipments WHERE id = ?', [$task['refId']]);
            if (!$shipment || !$shipment['detailPath']) {
                return;
            }
            $orders = Store::upsertShipmentOrders($shipment['id'], Parse::shipmentOrders($source->page($shipment['detailPath'])), $shipment['shipDate']);
            $inserted = 0;
            foreach ($orders as $o) {
                if ($o['viewPath']) {
                    $inserted += self::insertTask($jobId, 'INVOICE', $o['id']);
                }
            }
            Db::update('btgt_shipments', ['detailStatus' => 'DONE'], ['id' => $shipment['id']]);
            Db::run('UPDATE btgt_sync_jobs SET shipmentsDone = shipmentsDone + 1, ordersFound = ordersFound + ?, updatedAt = ? WHERE id = ?', [$inserted, Clock::db(), $jobId]);
            return;
        }
        $order = Db::one('SELECT id, viewPath FROM btgt_orders WHERE id = ?', [$task['refId']]);
        if (!$order || !$order['viewPath']) {
            return;
        }
        Store::saveInvoice($order['id'], Parse::invoice($source->page($order['viewPath'])));
        Db::run('UPDATE btgt_sync_jobs SET ordersDone = ordersDone + 1, updatedAt = ? WHERE id = ?', [Clock::db(), $jobId]);
    }

    private static function markFailed(string $jobId, array $task): void
    {
        if ($task['kind'] === 'INVOICE') {
            Db::run("UPDATE btgt_orders SET detailStatus = 'FAILED', updatedAt = ? WHERE id = ?", [Clock::db(), $task['refId']]);
            Db::run('UPDATE btgt_sync_jobs SET ordersFailed = ordersFailed + 1, updatedAt = ? WHERE id = ?', [Clock::db(), $jobId]);
        } elseif ($task['kind'] === 'SHIPMENT_DETAIL') {
            Db::run("UPDATE btgt_shipments SET detailStatus = 'FAILED' WHERE id = ?", [$task['refId']]);
        }
    }

    /** COMPLETED only when every task is DONE; any FAILED task makes the job PARTIAL. */
    private static function finishIfDone(string $jobId, \DateTimeImmutable $now): string
    {
        if ((int) Db::value("SELECT COUNT(*) FROM btgt_sync_tasks WHERE jobId = ? AND status IN ('PENDING', 'RUNNING')", [$jobId])) {
            return 'RUNNING';
        }
        $failed = (int) Db::value("SELECT COUNT(*) FROM btgt_sync_tasks WHERE jobId = ? AND status = 'FAILED'", [$jobId]);
        $done = (int) Db::value("SELECT COUNT(*) FROM btgt_sync_tasks WHERE jobId = ? AND status = 'DONE'", [$jobId]);
        $status = $failed === 0 ? 'COMPLETED' : ($done === 0 ? 'FAILED' : 'PARTIAL');
        Db::update('btgt_sync_jobs', ['status' => $status, 'stage' => 'DONE', 'finishedAt' => Clock::db($now)], ['id' => $jobId], true);
        if ($status === 'COMPLETED') {
            $job = Db::one('SELECT dateFrom, dateTo FROM btgt_sync_jobs WHERE id = ?', [$jobId]);
            $conn = Db::one("SELECT syncedThrough FROM btgt_connection WHERE id = 'default'");
            // Advance the incremental watermark only over a contiguous, fully synchronised range.
            $through = $conn['syncedThrough'] ?? null;
            $contiguous = !$through || $job['dateFrom'] <= self::addDays($through, 1);
            $data = ['lastSyncAt' => Clock::db($now), 'updatedAt' => Clock::db()];
            if ($contiguous && (!$through || $job['dateTo'] > $through)) {
                $data['syncedThrough'] = $job['dateTo'];
            }
            if ($conn) {
                Db::update('btgt_connection', $data, ['id' => 'default']);
            } else {
                Db::insert('btgt_connection', ['id' => 'default', 'status' => 'DISCONNECTED'] + $data);
            }
        }
        IntegrationLog::write('BTGT', 'sync', $status === 'COMPLETED' ? 'INFO' : 'WARN', "Таталт дууслаа: $status", null, null, ['jobId' => $jobId, 'failed' => $failed, 'done' => $done]);
        return $status;
    }

    /**
     * Scheduler step: create an automatic incremental job when due
     * (btgt.autoEnabled), then run ONE batch of whatever job is active.
     * Never backfills history on its own: at most the last 7 days.
     * (The Node "continuous" mode is not ported: cron runs are bounded.)
     */
    public static function scheduled(?\DateTimeImmutable $now = null, bool $dryRun = false): array
    {
        $now ??= Clock::now();
        $s = Settings::all();
        $active = self::activeJobId();
        $created = null;
        if (!$active && ($s['btgt.autoEnabled'] ?? '') === 'true') {
            $interval = Settings::int((string) ($s['btgt.intervalMinutes'] ?? ''), 60, 15, 1440) * 60_000;
            $last = Db::value("SELECT createdAt FROM btgt_sync_jobs WHERE mode = 'AUTO' ORDER BY createdAt DESC LIMIT 1");
            if (!$last || Clock::ms($now) - Clock::ms(Clock::fromDb($last)) >= $interval) {
                $today = Clock::ubDay($now);
                $conn = Db::one("SELECT syncedThrough, status FROM btgt_connection WHERE id = 'default'");
                if (($conn['status'] ?? null) === 'CONNECTED') {
                    $overlap = Settings::int((string) ($s['btgt.overlapDays'] ?? ''), 2, 0, 7);
                    $floor = self::addDays($today, -(self::WINDOW_DAYS - 1));
                    $fromWatermark = $conn['syncedThrough'] ? self::addDays($conn['syncedThrough'], -$overlap) : self::addDays($today, -$overlap);
                    $from = $fromWatermark < $floor ? $floor : ($fromWatermark > $today ? $today : $fromWatermark);
                    if ($dryRun) {
                        return ['wouldCreate' => ['from' => $from, 'to' => $today]];
                    }
                    $created = self::create($from, $today, 'AUTO', null, $now)['id'];
                }
            }
        }
        if ($dryRun) {
            return ['active' => (bool) $active, 'wouldRunBatch' => (bool) $active];
        }
        if (!$active && !$created) {
            return ['skipped' => 'Хүлээгдэж буй таталт алга'];
        }
        return ['created' => $created] + self::runBatch(null, null, $now);
    }

    /** Progress numbers for the UI (safe to poll). */
    public static function progress(string $jobId): ?array
    {
        $job = Db::one('SELECT * FROM btgt_sync_jobs WHERE id = ?', [$jobId]);
        if (!$job) {
            return null;
        }
        $c = [];
        foreach (Db::all('SELECT status, COUNT(*) AS n FROM btgt_sync_tasks WHERE jobId = ? GROUP BY status', [$jobId]) as $r) {
            $c[$r['status']] = (int) $r['n'];
        }
        $total = array_sum($c);
        $finished = ($c['DONE'] ?? 0) + ($c['FAILED'] ?? 0) + ($c['CANCELLED'] ?? 0);
        return [
            'id' => $job['id'],
            'status' => $job['status'],
            'stage' => $job['stage'],
            'mode' => $job['mode'],
            'dateFrom' => $job['dateFrom'],
            'dateTo' => $job['dateTo'],
            'shipmentsTotal' => (int) $job['shipmentsTotal'],
            'shipmentsDone' => (int) $job['shipmentsDone'],
            'ordersFound' => (int) $job['ordersFound'],
            'ordersDone' => (int) $job['ordersDone'],
            'ordersFailed' => (int) $job['ordersFailed'],
            'remaining' => ($c['PENDING'] ?? 0) + ($c['RUNNING'] ?? 0),
            'failedTasks' => $c['FAILED'] ?? 0,
            'percent' => $total ? (int) floor($finished / $total * 100) : 0,
            'lastError' => $job['lastError'],
            'updatedAt' => Clock::isoFromDb($job['updatedAt']),
            'createdAt' => Clock::isoFromDb($job['createdAt']),
            'finishedAt' => Clock::isoFromDb($job['finishedAt']),
        ];
    }
}
