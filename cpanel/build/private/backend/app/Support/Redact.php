<?php

declare(strict_types=1);

namespace App\Support;

/** Remove configured secrets from text before it is logged (redact() in src/server/env.ts). */
final class Redact
{
    private const SECRET_VARS = ['TIMELY_API_KEY', 'APP_SECRET', 'CRON_SECRET', 'BTGT_USERNAME', 'BTGT_PASSWORD', 'BTGT_SESSION_ENCRYPTION_KEY', 'VAPID_PRIVATE_KEY', 'DB_PASSWORD'];

    public static function text(string $text): string
    {
        $secrets = [];
        foreach (self::SECRET_VARS as $k) {
            $v = Env::get($k);
            if ($v !== null && strlen($v) >= 6) {
                $secrets[] = $v;
            }
        }
        try {
            $db = Env::database();
            if (strlen($db['password']) >= 4) {
                $secrets[] = $db['password'];
            }
        } catch (\Throwable) {
        }
        $out = $text;
        foreach ($secrets as $s) {
            $out = str_replace($s, '[REDACTED]', $out);
        }
        $rules = [
            '#mysql://[^\s@]+@#i' => 'mysql://[REDACTED]@',
            '/timely_sk_[A-Za-z0-9_-]+/' => 'timely_sk_[REDACTED]',
            '/Bearer\s+[A-Za-z0-9._-]{12,}/' => 'Bearer [REDACTED]',
            '/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/' => '[JWT_REDACTED]',
            '/((?:set-)?cookie["\']?\s*[:=]\s*)[^\n]+/i' => '$1[REDACTED]',
            '/((?:password|passwd|pwd)["\']?\s*[:=]\s*)[^\s&"\',}]+/i' => '$1[REDACTED]',
        ];
        foreach ($rules as $re => $rep) {
            $out = preg_replace($re, $rep, $out) ?? $out;
        }
        return $out;
    }
}
