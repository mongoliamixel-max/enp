<?php

declare(strict_types=1);

namespace App\Notifications;

use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Links;
use App\Support\Uuid;

/**
 * Transactional notification outbox — enqueue side (port of enqueue(),
 * cancelPendingNotifications(), retryNotification() in
 * src/server/notifications/outbox.ts). Call enqueue() inside the business
 * transaction: a notification exists iff the change was committed. Delivery
 * is done by Dispatcher (cron / after-response kick).
 */
final class Outbox
{
    public const MAX_ATTEMPTS = 5;
    public const PUSH_KEY_SUFFIX = '#push';
    public const TITLE_LIMIT = 255;
    public const BODY_LIMIT = 2000;

    private static bool $kick = false;

    /**
     * @param list<array<string,mixed>> $items each: event, employeeId, dedupeKey, and optionally
     *   entityType, entityId, source, createdById, title, body, batchId, scheduleId, automationKey,
     *   scheduledFor (DateTimeImmutable), channel, link, category
     * @return int number of NEW logical notifications
     */
    public static function enqueue(array $items): int
    {
        if (!$items) {
            return 0;
        }
        $needsRules = false;
        foreach ($items as $i) {
            if (empty($i['channel']) && Rules::isEvent($i['event'])) {
                $needsRules = true;
                break;
            }
        }
        $rules = $needsRules ? Rules::all() : null;
        $resolved = [];
        foreach ($items as $i) {
            $channel = $i['channel'] ?? 'TIMELY';
            $title = $i['title'] ?? null;
            $body = $i['body'] ?? null;
            $fromTemplate = false;
            if (empty($i['channel']) && $rules && Rules::isEvent($i['event'])) {
                $rule = $rules[$i['event']];
                if (!$rule['enabled']) {
                    continue; // administrator switched this event off
                }
                $channel = $rule['channel'];
                if (!$title) {
                    $t = Rules::text($i['event'], $rule);
                    $title = $t['title'];
                    $body = $body ?? $t['body'];
                    $fromTemplate = !$rule['title'] && !$rule['body'];
                }
            }
            $tpl = Templates::ALL[$i['event']] ?? null;
            if (!$title && $tpl) {
                $title = $tpl['title'];
                $body = $body ?? $tpl['body'];
                $fromTemplate = true;
            }
            $title = mb_substr(trim((string) $title), 0, self::TITLE_LIMIT);
            $body = mb_substr(trim((string) $body), 0, self::BODY_LIMIT);
            if ($title === '' || $body === '') {
                throw new \LogicException('Notification text missing for ' . $i['event']);
            }
            $resolved[] = $i + ['_channel' => $channel, '_title' => $title, '_body' => $body, '_fromTemplate' => $fromTemplate];
        }
        if (!$resolved) {
            return 0;
        }

        $keys = array_map(fn ($i) => (string) $i['dedupeKey'], $resolved);
        $allKeys = array_merge($keys, array_map(fn ($k) => $k . self::PUSH_KEY_SUFFIX, $keys));
        $existing = [];
        foreach (Db::all('SELECT dedupeKey FROM notifications WHERE dedupeKey IN (' . Db::in($allKeys) . ')', $allKeys) as $r) {
            $existing[str_replace(self::PUSH_KEY_SUFFIX, '', (string) $r['dedupeKey'])] = true;
        }
        foreach (Db::all('SELECT dedupeKey FROM inbox_notifications WHERE dedupeKey IN (' . Db::in($keys) . ')', $keys) as $r) {
            $existing[(string) $r['dedupeKey']] = true;
        }
        $seen = [];
        $rows = [];
        foreach ($resolved as $i) {
            $k = (string) $i['dedupeKey'];
            if (isset($existing[$k]) || isset($seen[$k])) {
                continue;
            }
            $seen[$k] = true;
            $rows[] = $i;
        }
        if (!$rows) {
            return 0;
        }
        $defaultBatch = Uuid::v4();
        $now = Clock::db();
        foreach ($rows as $i) {
            $inboxId = Uuid::v4();
            $link = Links::safeAppPath($i['link'] ?? null) ?? Links::linkFor($i['event'], $i['entityType'] ?? null, $i['entityId'] ?? null);
            Db::insert('inbox_notifications', [
                'id' => $inboxId,
                'employeeId' => $i['employeeId'],
                'title' => $i['_title'],
                'body' => $i['_body'],
                'category' => mb_substr((string) ($i['category'] ?? $i['event']), 0, 40),
                'link' => $link,
                'entityType' => $i['entityType'] ?? null,
                'entityId' => $i['entityId'] ?? null,
                'source' => $i['source'] ?? 'AUTOMATION',
                'dedupeKey' => $i['dedupeKey'],
                'createdAt' => $now,
            ]);
            $base = [
                'eventType' => $i['event'],
                'source' => $i['source'] ?? 'AUTOMATION',
                'employeeId' => $i['employeeId'],
                'title' => $i['_title'],
                'body' => $i['_body'],
                'templateKey' => $i['_fromTemplate'] ? $i['event'] : null,
                'status' => 'QUEUED',
                'batchId' => $i['batchId'] ?? $defaultBatch,
                'scheduleId' => $i['scheduleId'] ?? null,
                'automationKey' => $i['automationKey'] ?? null,
                'scheduledFor' => isset($i['scheduledFor']) && $i['scheduledFor'] ? Clock::db($i['scheduledFor']) : null,
                'entityType' => $i['entityType'] ?? null,
                'entityId' => $i['entityId'] ?? null,
                'createdById' => $i['createdById'] ?? null,
                'inboxId' => $inboxId,
                'createdAt' => $now,
                'updatedAt' => $now,
            ];
            if ($i['_channel'] === 'TIMELY' || $i['_channel'] === 'BOTH') {
                Db::insert('notifications', $base + ['channel' => 'TIMELY', 'dedupeKey' => $i['dedupeKey']]);
            }
            if ($i['_channel'] === 'WEB_PUSH' || $i['_channel'] === 'BOTH') {
                Db::insert('notifications', $base + ['channel' => 'WEB_PUSH', 'dedupeKey' => $i['dedupeKey'] . self::PUSH_KEY_SUFFIX]);
            }
        }
        return count($rows);
    }

    /** Ask for delivery right after the response (see Kernel / Dispatcher::afterResponse). */
    public static function kick(): void
    {
        self::$kick = true;
    }

    public static function takeKick(): bool
    {
        $k = self::$kick;
        self::$kick = false;
        return $k;
    }

    public static function cancelPending(string $employeeId, string $reason): int
    {
        return Db::run(
            "UPDATE notifications SET status = 'CANCELLED', statusNote = ?, nextAttemptAt = NULL, lockedUntil = NULL, updatedAt = ? WHERE employeeId = ? AND status IN ('QUEUED','SENDING')",
            [$reason, Clock::db(), $employeeId],
        )->rowCount();
    }

    /** Admin: put an eligible FAILED notification back in the queue. */
    public static function retry(string $id, string $actorId): bool
    {
        $n = Db::one('SELECT id, status, retryable, channel, httpStatus FROM notifications WHERE id = ?', [$id]);
        if (!$n || $n['status'] !== 'FAILED' || !$n['retryable']) {
            return false;
        }
        $data = ['status' => 'QUEUED', 'attempts' => 0, 'nextAttemptAt' => null, 'lockedUntil' => null, 'statusNote' => 'Админ дахин илгээхээр дараалалд оруулсан'];
        if ($n['channel'] === 'TIMELY') {
            // If Timely may have processed the original request (network/5xx), keep the
            // key so a repeat is recognised as a duplicate; otherwise start a new batch.
            $hs = $n['httpStatus'] === null ? null : (int) $n['httpStatus'];
            $keepKey = $hs === null || $hs >= 500 || $hs === 200;
            if (!$keepKey) {
                $data += ['sendBatchId' => null, 'idempotencyKey' => null];
            }
        } elseif ($n['channel'] !== 'WEB_PUSH') {
            return false;
        }
        Db::update('notifications', $data, ['id' => $id], true);
        Audit::log($actorId, 'NOTIFICATION_RETRY', 'NOTIFICATION', $id);
        return true;
    }
}
