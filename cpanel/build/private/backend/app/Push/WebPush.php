<?php

declare(strict_types=1);

namespace App\Push;

use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;
use App\Support\IntegrationLog;
use App\Support\Uuid;
use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\WebPush as Sender;

/**
 * Standard Web Push (Push API + VAPID) — port of src/server/push/webpush.ts.
 *   * subscriptions are bound to the SIGNED-IN employee and session on the server;
 *   * endpoints must be HTTPS URLs of known browser push services (SSRF guard),
 *     checked when registering AND before every send;
 *   * endpoints and keys are never shown in the admin UI or logged;
 *   * the VAPID private key stays in the server environment.
 * A 2xx answer means the push service ACCEPTED the message — not that it was read.
 */
final class WebPush
{
    public const MAX_ATTEMPTS = 4;
    public const MAX_DEVICES_PER_EMPLOYEE = 10;
    private const BACKOFF_MS = [60_000, 5 * 60_000, 20 * 60_000];
    private const LOCK_MS = 2 * 60_000;

    private const PUSH_HOSTS = [
        '/^fcm\.googleapis\.com$/',
        '/^android\.googleapis\.com$/',
        '/^updates\.push\.services\.mozilla\.com$/',
        '/^[a-z0-9-]+\.push\.services\.mozilla\.com$/',
        '/^web\.push\.apple\.com$/',
        '/^[a-z0-9-]+\.push\.apple\.com$/',
        '/^[a-z0-9-]+\.notify\.windows\.com$/',
    ];
    private const B64URL = '/^[A-Za-z0-9_-]+={0,2}$/';

    /** @var null|callable(array $target, string $payload): array{ok:bool,statusCode:?int} test hook */
    public static $sender = null;

    public static function isAllowedEndpoint(string $endpoint): bool
    {
        $u = parse_url($endpoint);
        if (!is_array($u) || strtolower($u['scheme'] ?? '') !== 'https' || isset($u['user']) || isset($u['pass']) || (isset($u['port']) && (int) $u['port'] !== 443) || empty($u['host'])) {
            return false;
        }
        if (preg_match('/[\s\\\\]/', $endpoint)) {
            return false;
        }
        $host = strtolower($u['host']);
        foreach (self::PUSH_HOSTS as $re) {
            if (preg_match($re, $host)) {
                return true;
            }
        }
        return false;
    }

    /** @return array{ok:true,value:array}|array{ok:false,message:string} */
    public static function validateSubscription(mixed $raw): array
    {
        $endpoint = is_array($raw) && is_string($raw['endpoint'] ?? null) ? trim($raw['endpoint']) : '';
        $keys = is_array($raw) && is_array($raw['keys'] ?? null) ? $raw['keys'] : [];
        $p256dh = is_string($keys['p256dh'] ?? null) ? trim($keys['p256dh']) : '';
        $auth = is_string($keys['auth'] ?? null) ? trim($keys['auth']) : '';
        if ($endpoint === '' || strlen($endpoint) > 2000 || !self::isAllowedEndpoint($endpoint)) {
            return ['ok' => false, 'message' => 'Төхөөрөмжийн мэдэгдлийн хаяг зөвшөөрөгдөөгүй байна.'];
        }
        if (!preg_match(self::B64URL, $p256dh) || strlen($p256dh) < 80 || strlen($p256dh) > 120) {
            return ['ok' => false, 'message' => 'Төхөөрөмжийн түлхүүр буруу байна.'];
        }
        if (!preg_match(self::B64URL, $auth) || strlen($auth) < 16 || strlen($auth) > 40) {
            return ['ok' => false, 'message' => 'Төхөөрөмжийн түлхүүр буруу байна.'];
        }
        return ['ok' => true, 'value' => ['endpoint' => $endpoint, 'keys' => ['p256dh' => $p256dh, 'auth' => $auth]]];
    }

    public static function endpointHash(string $endpoint): string
    {
        return hash('sha256', $endpoint);
    }

    public static function deviceLabel(?string $ua): string
    {
        $s = (string) $ua;
        $os = preg_match('/iPhone|iPad/', $s) ? 'iPhone/iPad' : (preg_match('/Android/', $s) ? 'Android' : (preg_match('/Windows/', $s) ? 'Windows' : (preg_match('/Mac OS X/', $s) ? 'Mac' : (preg_match('/Linux/', $s) ? 'Linux' : 'Төхөөрөмж'))));
        $br = preg_match('/Edg\//', $s) ? 'Edge' : (preg_match('/SamsungBrowser/', $s) ? 'Samsung Internet' : (preg_match('/Firefox\//', $s) ? 'Firefox' : (preg_match('/CriOS|Chrome\//', $s) ? 'Chrome' : (preg_match('/Safari\//', $s) ? 'Safari' : 'Хөтөч'))));
        return "$os · $br";
    }

    /** Register (or re-assign) the current browser's subscription to the signed-in employee and session. */
    public static function register(string $employeeId, ?string $sessionId, array $input, ?string $userAgent = null, ?string $origin = null): array
    {
        $now = Clock::db();
        $hash = self::endpointHash($input['endpoint']);
        $data = [
            'employeeId' => $employeeId, 'sessionId' => $sessionId, 'endpoint' => $input['endpoint'], 'p256dh' => $input['keys']['p256dh'], 'auth' => $input['keys']['auth'],
            'deviceLabel' => self::deviceLabel($userAgent), 'userAgent' => $userAgent !== null ? mb_substr($userAgent, 0, 250) : null,
            'origin' => $origin !== null && $origin !== '' ? mb_substr($origin, 0, 250) : Env::appUrl(),
            'isActive' => 1, 'revokedAt' => null, 'revokeReason' => null, 'failureCount' => 0, 'lastSeenAt' => $now,
        ];
        return Db::transaction(function () use ($hash, $data, $employeeId, $now) {
            $existing = Db::one('SELECT id, employeeId FROM push_subscriptions WHERE endpointHash = ? FOR UPDATE', [$hash]);
            if ($existing) {
                Db::update('push_subscriptions', $data, ['id' => $existing['id']], true);
                $id = $existing['id'];
            } else {
                $id = Db::insert('push_subscriptions', $data + ['endpointHash' => $hash, 'createdAt' => $now, 'updatedAt' => $now]);
            }
            $active = array_column(Db::all('SELECT id FROM push_subscriptions WHERE employeeId = ? AND isActive = 1 ORDER BY lastSeenAt DESC', [$employeeId]), 'id');
            $extra = array_slice($active, self::MAX_DEVICES_PER_EMPLOYEE);
            if ($extra) {
                Db::run("UPDATE push_subscriptions SET isActive = 0, revokedAt = ?, revokeReason = 'LIMIT', updatedAt = ? WHERE id IN (" . Db::in($extra) . ')', array_merge([$now, $now], $extra));
            }
            return ['id' => $id, 'reassigned' => $existing !== null && $existing['employeeId'] !== $employeeId];
        });
    }

    /** @param array{employeeId?:string,sessionIds?:list<string>,ids?:list<string>,endpointHash?:string} $where */
    public static function revoke(array $where, string $reason): int
    {
        $cond = ['isActive = 1'];
        $p = [];
        if (!empty($where['employeeId'])) {
            $cond[] = 'employeeId = ?';
            $p[] = $where['employeeId'];
        }
        foreach (['sessionIds' => 'sessionId', 'ids' => 'id'] as $k => $col) {
            if (isset($where[$k])) {
                if (!$where[$k]) {
                    return 0;
                }
                $cond[] = "$col IN (" . Db::in($where[$k]) . ')';
                array_push($p, ...$where[$k]);
            }
        }
        if (!empty($where['endpointHash'])) {
            $cond[] = 'endpointHash = ?';
            $p[] = $where['endpointHash'];
        }
        if (count($cond) === 1) {
            return 0;
        }
        $now = Clock::db();
        return Db::run('UPDATE push_subscriptions SET isActive = 0, revokedAt = ?, revokeReason = ?, updatedAt = ? WHERE ' . implode(' AND ', $cond), array_merge([$now, mb_substr($reason, 0, 120), $now], $p))->rowCount();
    }

    /** Lock-screen text: short; details only inside the app. */
    public static function payload(array $m): string
    {
        $body = mb_strlen($m['body']) > 160 ? mb_substr($m['body'], 0, 157) . '…' : $m['body'];
        return json_encode(['v' => 1, 'id' => $m['id'], 'title' => mb_substr($m['title'], 0, 80), 'body' => $body, 'url' => $m['url'], 'tag' => $m['tag']], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    private static ?Sender $client = null;

    /** @return array{ok:bool,statusCode:?int} */
    private static function send(array $target, string $payload): array
    {
        if (self::$sender) {
            return (self::$sender)($target, $payload);
        }
        $cfg = PushConfig::get();
        try {
            self::$client ??= new Sender(['VAPID' => ['subject' => $cfg['subject'], 'publicKey' => $cfg['publicKey'], 'privateKey' => $cfg['privateKey']]], ['TTL' => 24 * 3600, 'urgency' => 'normal'], 10);
            $sub = Subscription::create(['endpoint' => $target['endpoint'], 'keys' => ['p256dh' => $target['p256dh'], 'auth' => $target['auth']]]);
            $r = self::$client->sendOneNotification($sub, $payload);
            $status = $r->getResponse()?->getStatusCode();
            return ['ok' => $r->isSuccess(), 'statusCode' => $status];
        } catch (\Throwable) {
            return ['ok' => false, 'statusCode' => null];
        }
    }

    private static function done(string $id, string $status, string $note, array $extra = []): void
    {
        Db::update('notifications', ['status' => $status, 'statusNote' => $note, 'nextAttemptAt' => null, 'lockedUntil' => null] + $extra, ['id' => $id], true);
    }

    /** Deliver due WEB_PUSH rows. Called by Dispatcher under its database lock. */
    public static function dispatch(?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $nowDb = Clock::db($now);
        $report = ['sent' => 0, 'skipped' => 0, 'failed' => 0, 'requeued' => 0, 'revoked' => 0];
        Db::run("UPDATE notifications SET status = 'QUEUED', lockedUntil = NULL, updatedAt = ? WHERE channel = 'WEB_PUSH' AND status = 'SENDING' AND lockedUntil < ?", [Clock::db(), $nowDb]);
        $due = Db::all(
            "SELECT n.*, e.isActive AS eActive, e.employmentStatus AS eStatus, e.notificationsEnabled AS eNotify
             FROM notifications n JOIN employees e ON e.id = n.employeeId
             WHERE n.channel = 'WEB_PUSH' AND n.status = 'QUEUED' AND (n.nextAttemptAt IS NULL OR n.nextAttemptAt <= ?)
             ORDER BY n.createdAt ASC LIMIT 200",
            [$nowDb],
        );
        if (!$due) {
            return $report;
        }
        $cfg = PushConfig::get();
        foreach ($due as $n) {
            if (!$n['eActive'] || $n['eStatus'] !== 'ACTIVE') {
                self::done($n['id'], 'CANCELLED', 'Ажилтны хандалт хаагдсан тул цуцалсан');
                $report['skipped']++;
                continue;
            }
            if (!$n['eNotify'] && $n['source'] !== 'TEST') {
                self::done($n['id'], 'SKIPPED', 'Ажилтанд мэдэгдэл илгээхгүй гэж тохируулсан');
                $report['skipped']++;
                continue;
            }
            if (!$cfg['enabled']) {
                self::done($n['id'], 'SKIPPED', $cfg['configured'] ? 'Web Push унтраалттай (WEB_PUSH_ENABLED=false)' : 'Web Push тохируулаагүй (VAPID түлхүүр)');
                $report['skipped']++;
                continue;
            }
            $subs = Db::all('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE employeeId = ? AND isActive = 1', [$n['employeeId']]);
            if (!$subs) {
                self::done($n['id'], 'SKIPPED', 'Идэвхтэй төхөөрөмж бүртгэлгүй (NO_SUBSCRIPTION)', ['deviceCount' => 0, 'acceptedCount' => 0]);
                $report['skipped']++;
                continue;
            }
            Db::run("UPDATE notifications SET status = 'SENDING', lockedUntil = ?, attempts = attempts + 1, updatedAt = ? WHERE id = ?", [Clock::db($now->modify('+' . self::LOCK_MS . ' milliseconds')), Clock::db(), $n['id']]);
            $attempts = (int) $n['attempts'] + 1;
            $ref = $n['inboxId'] ?: $n['id'];
            $payload = self::payload(['id' => $ref, 'title' => $n['title'], 'body' => $n['body'], 'url' => $n['inboxId'] ? "/n/{$n['inboxId']}" : '/notifications', 'tag' => $ref]);
            $accepted = $transient = 0;
            $lastStatus = null;
            foreach ($subs as $s) {
                if (!self::isAllowedEndpoint($s['endpoint'])) {
                    self::revoke(['ids' => [$s['id']]], 'ENDPOINT_NOT_ALLOWED');
                    $report['revoked']++;
                    continue;
                }
                $r = self::send($s, $payload);
                $lastStatus = $r['statusCode'];
                if ($r['ok']) {
                    $accepted++;
                    Db::update('push_subscriptions', ['lastSuccessAt' => $nowDb, 'failureCount' => 0], ['id' => $s['id']], true);
                } elseif ($r['statusCode'] === 404 || $r['statusCode'] === 410) {
                    self::revoke(['ids' => [$s['id']]], "EXPIRED_{$r['statusCode']}");
                    $report['revoked']++;
                } else {
                    if ($r['statusCode'] === null || $r['statusCode'] === 429 || $r['statusCode'] >= 500) {
                        $transient++;
                    }
                    Db::run('UPDATE push_subscriptions SET failureCount = failureCount + 1, updatedAt = ? WHERE id = ?', [Clock::db(), $s['id']]);
                }
            }
            $total = count($subs);
            if ($accepted > 0) {
                self::done($n['id'], 'SENT', "Push үйлчилгээ хүлээн авсан: $accepted/$total төхөөрөмж (утсанд харагдсан эсэх тодорхойгүй)", ['sentAt' => $nowDb, 'httpStatus' => 201, 'deviceCount' => $total, 'acceptedCount' => $accepted, 'retryable' => 0]);
                $report['sent']++;
            } elseif ($transient > 0 && $attempts < self::MAX_ATTEMPTS) {
                $delay = self::BACKOFF_MS[min($attempts - 1, count(self::BACKOFF_MS) - 1)];
                Db::update('notifications', ['status' => 'QUEUED', 'lockedUntil' => null, 'httpStatus' => $lastStatus, 'deviceCount' => $total, 'acceptedCount' => 0, 'nextAttemptAt' => Clock::db($now->modify("+$delay milliseconds")), 'statusNote' => 'Push үйлчилгээ түр алдаа өгсөн, дахин оролдоно'], ['id' => $n['id']], true);
                $report['requeued']++;
            } else {
                self::done($n['id'], 'FAILED', $transient ? 'Push үйлчилгээ ' . self::MAX_ATTEMPTS . ' удаа алдаа өгсөн' : 'Төхөөрөмж бүр татгалзсан эсвэл хүчингүй болсон', ['httpStatus' => $lastStatus, 'deviceCount' => $total, 'acceptedCount' => 0, 'retryable' => $transient > 0 ? 1 : 0]);
                $report['failed']++;
            }
        }
        if ($report['failed'] || $report['revoked']) {
            IntegrationLog::write('WEB_PUSH', 'dispatch', $report['failed'] ? 'WARN' : 'INFO', "Web Push: {$report['sent']} илгээсэн, {$report['failed']} амжилтгүй, {$report['revoked']} төхөөрөмж хүчингүй болсон");
        }
        return $report;
    }
}
