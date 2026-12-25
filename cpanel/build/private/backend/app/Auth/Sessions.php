<?php

declare(strict_types=1);

namespace App\Auth;

use App\Support\Clock;
use App\Support\Db;

/**
 * Database-backed opaque sessions — byte-for-byte the scheme of
 * src/server/auth.ts, so sessions created by the Next.js application stay
 * valid after the switch (and vice versa during a rollback):
 *   cookie `mixel_session` = 32 random bytes, base64url
 *   sessions.tokenHash     = sha256(token) hex
 *   absolute TTL 30 days, idle 7 days, lastSeenAt touched every 5 minutes.
 */
final class Sessions
{
    public const COOKIE = 'mixel_session';
    public const TTL_MS = 30 * 24 * 60 * 60 * 1000;
    public const IDLE_MS = 7 * 24 * 60 * 60 * 1000;
    public const TOUCH_EVERY_MS = 5 * 60 * 1000;

    public static function hashToken(string $token): string
    {
        return hash('sha256', $token);
    }

    /** @return array{token:string,expiresAt:\DateTimeImmutable,id:string} */
    public static function create(string $employeeId, ?string $userAgent): array
    {
        $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $expires = Clock::now()->modify('+' . (self::TTL_MS / 1000) . ' seconds');
        $id = Db::insert('sessions', [
            'tokenHash' => self::hashToken($token),
            'employeeId' => $employeeId,
            'expiresAt' => Clock::db($expires),
            'lastSeenAt' => Clock::db(),
            'createdAt' => Clock::db(),
            'userAgent' => $userAgent === null ? null : mb_substr($userAgent, 0, 200),
        ]);
        return ['token' => $token, 'expiresAt' => $expires, 'id' => $id];
    }

    /**
     * Session + actor for a cookie token (no mustChangePassword gate).
     *
     * @return array{actor:Actor,sessionId:string}|null
     */
    public static function resolve(?string $token): ?array
    {
        if (!$token) {
            return null;
        }
        $s = Db::one('SELECT id, employeeId, expiresAt, lastSeenAt FROM sessions WHERE tokenHash = ?', [self::hashToken($token)]);
        if (!$s) {
            return null;
        }
        $nowMs = (int) Clock::now()->format('Uv');
        $expires = (int) Clock::fromDb($s['expiresAt'])->format('Uv');
        $lastSeen = (int) Clock::fromDb($s['lastSeenAt'])->format('Uv');
        if ($expires < $nowMs || $lastSeen < $nowMs - self::IDLE_MS) {
            return null;
        }
        $actor = Access::loadActor($s['employeeId']);
        if (!$actor) {
            return null;
        }
        if ($lastSeen < $nowMs - self::TOUCH_EVERY_MS) {
            Db::update('sessions', ['lastSeenAt' => Clock::db()], ['id' => $s['id']]);
            Db::update('employees', ['lastActivityAt' => Clock::db()], ['id' => $actor->id], true);
        }
        return ['actor' => $actor, 'sessionId' => $s['id']];
    }

    /** Delete one session by its cookie token; its push devices are revoked first. */
    public static function destroy(string $token): void
    {
        $s = Db::one('SELECT id FROM sessions WHERE tokenHash = ?', [self::hashToken($token)]);
        if ($s) {
            // This browser must not receive the signed-out employee's private notifications.
            self::revokePush(['sessionId' => [$s['id']]], 'LOGOUT');
            Db::run('DELETE FROM sessions WHERE id = ?', [$s['id']]);
        }
    }

    /**
     * Invalidate every session of an employee (deactivation, password change or
     * reset), optionally keeping $exceptSessionId. Push subscriptions registered
     * from those sessions are deactivated too. Returns the number removed.
     */
    public static function revokeAll(string $employeeId, ?string $exceptSessionId = null): int
    {
        if ($exceptSessionId === null) {
            self::revokePush(['employeeId' => $employeeId], 'SESSIONS_REVOKED');
            return Db::run('DELETE FROM sessions WHERE employeeId = ?', [$employeeId])->rowCount();
        }
        $ids = array_column(Db::all('SELECT id FROM sessions WHERE employeeId = ? AND id <> ?', [$employeeId, $exceptSessionId]), 'id');
        if (!$ids) {
            return 0;
        }
        self::revokePush(['sessionId' => $ids], 'SESSIONS_REVOKED');
        return Db::run('DELETE FROM sessions WHERE id IN (' . Db::in($ids) . ')', $ids)->rowCount();
    }

    /** @param array{employeeId?:string,sessionId?:list<string>} $where */
    private static function revokePush(array $where, string $reason): void
    {
        $now = Clock::db();
        if (isset($where['employeeId'])) {
            Db::run('UPDATE push_subscriptions SET isActive = 0, revokedAt = ?, revokeReason = ?, updatedAt = ? WHERE isActive = 1 AND employeeId = ?', [$now, $reason, $now, $where['employeeId']]);
        } elseif (!empty($where['sessionId'])) {
            $ids = $where['sessionId'];
            Db::run('UPDATE push_subscriptions SET isActive = 0, revokedAt = ?, revokeReason = ?, updatedAt = ? WHERE isActive = 1 AND sessionId IN (' . Db::in($ids) . ')', array_merge([$now, $reason, $now], $ids));
        }
    }
}
