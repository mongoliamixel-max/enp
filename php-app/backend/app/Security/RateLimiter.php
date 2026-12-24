<?php

declare(strict_types=1);

namespace App\Security;

/**
 * Fixed-window rate limiter with the same semantics as src/server/rate-limit.ts.
 * PHP has no long-lived process on shared hosting, so the counters live in
 * small files under the PRIVATE storage directory (flock-protected) instead of
 * process memory. Keys are hashed; nothing personal is written to disk.
 */
final class RateLimiter
{
    private static ?string $dir = null;

    public static function setDirectory(?string $dir): void
    {
        self::$dir = $dir;
    }

    private static function dir(): string
    {
        $d = self::$dir ?? dirname(__DIR__, 2) . '/storage/ratelimit';
        if (!is_dir($d)) {
            @mkdir($d, 0700, true);
        }
        return $d;
    }

    /** True if the call is allowed; false once $limit calls happened in the window. */
    public static function hit(string $key, int $limit, int $windowMs, ?int $nowMs = null): bool
    {
        $now = $nowMs ?? (int) floor(microtime(true) * 1000);
        $file = self::dir() . '/' . hash('sha256', $key) . '.json';
        $fh = @fopen($file, 'c+');
        if ($fh === false) {
            // Storage problem: fail open would remove protection; fail closed would lock
            // everyone out. Match the old in-memory behaviour per request: allow, but log.
            error_log('RateLimiter: storage unavailable');
            return true;
        }
        try {
            flock($fh, LOCK_EX);
            $raw = stream_get_contents($fh);
            $b = $raw ? json_decode($raw, true) : null;
            if (!is_array($b) || ($b['reset'] ?? 0) <= $now) {
                $b = ['count' => 1, 'reset' => $now + $windowMs];
                $allowed = true;
            } elseif ($b['count'] >= $limit) {
                $allowed = false;
            } else {
                $b['count']++;
                $allowed = true;
            }
            ftruncate($fh, 0);
            rewind($fh);
            fwrite($fh, (string) json_encode($b));
            fflush($fh);
            return $allowed;
        } finally {
            flock($fh, LOCK_UN);
            fclose($fh);
        }
    }

    /** Remove expired buckets (called from cron) and, in tests, everything. */
    public static function cleanup(bool $all = false, ?int $nowMs = null): int
    {
        $now = $nowMs ?? (int) floor(microtime(true) * 1000);
        $n = 0;
        foreach (glob(self::dir() . '/*.json') ?: [] as $f) {
            $b = json_decode((string) @file_get_contents($f), true);
            if ($all || !is_array($b) || ($b['reset'] ?? 0) <= $now) {
                @unlink($f) && $n++;
            }
        }
        return $n;
    }
}
