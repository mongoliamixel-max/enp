<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Database-backed mutual exclusion (port of src/server/locks.ts): one row per
 * lock name with an expiry in job_locks. Works on MySQL and MariaDB; a crashed
 * holder never blocks forever because the lock expires. Shared by web
 * requests and the cron runner, and compatible with the Node implementation
 * (same table and semantics), so old and new runners never overlap.
 */
final class Locks
{
    /** @return array{name:string,owner:string}|null */
    public static function acquire(string $name, int $ttlMs, ?\DateTimeImmutable $now = null): ?array
    {
        $now ??= Clock::now();
        $owner = getmypid() . '-' . Uuid::v4();
        $until = Clock::db($now->modify('+' . $ttlMs . ' milliseconds'));
        try {
            Db::insert('job_locks', ['name' => $name, 'owner' => $owner, 'lockedUntil' => $until, 'acquiredAt' => Clock::db($now)], false);
            return ['name' => $name, 'owner' => $owner];
        } catch (\Throwable $e) {
            if (!Db::isUniqueViolation($e)) {
                throw $e;
            }
        }
        $n = Db::run('UPDATE job_locks SET owner = ?, lockedUntil = ?, acquiredAt = ? WHERE name = ? AND lockedUntil < ?', [$owner, $until, Clock::db($now), $name, Clock::db($now)])->rowCount();
        return $n === 1 ? ['name' => $name, 'owner' => $owner] : null;
    }

    public static function renew(array $lock, int $ttlMs): bool
    {
        return Db::run('UPDATE job_locks SET lockedUntil = ? WHERE name = ? AND owner = ?', [Clock::db(Clock::now()->modify("+$ttlMs milliseconds")), $lock['name'], $lock['owner']])->rowCount() === 1;
    }

    public static function release(array $lock): void
    {
        Db::run('UPDATE job_locks SET lockedUntil = ? WHERE name = ? AND owner = ?', ['1970-01-01 00:00:00.000', $lock['name'], $lock['owner']]);
    }

    /** Run $fn while holding the lock; returns null (without running) if someone else holds it. */
    public static function with(string $name, int $ttlMs, callable $fn): mixed
    {
        $lock = self::acquire($name, $ttlMs);
        if (!$lock) {
            return null;
        }
        try {
            return $fn($lock);
        } finally {
            try {
                self::release($lock);
            } catch (\Throwable) {
            }
        }
    }
}
