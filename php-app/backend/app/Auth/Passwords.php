<?php

declare(strict_types=1);

namespace App\Auth;

/**
 * bcrypt, compatible in both directions with the bcryptjs hashes the Next.js
 * application stored ($2a$ / $2b$). New hashes are written with the $2b$
 * prefix (identical algorithm to PHP's $2y$) so the original application can
 * still verify them after a rollback.
 */
final class Passwords
{
    public const COST = 12; // BCRYPT_COST in src/server/auth.ts
    public const MIN = 8;
    public const MAX_BYTES = 72;

    public static function hash(string $password, int $cost = self::COST): string
    {
        $h = password_hash($password, PASSWORD_BCRYPT, ['cost' => $cost]);
        return str_starts_with($h, '$2y$') ? '$2b$' . substr($h, 4) : $h;
    }

    public static function verify(string $password, ?string $hash): bool
    {
        if ($hash === null || $hash === '') {
            return false;
        }
        return password_verify($password, $hash);
    }

    /** Same rules and messages as validatePassword() in src/server/auth.ts. */
    public static function validate(string $pw): ?string
    {
        if (mb_strlen($pw) < self::MIN) {
            return 'Нууц үг дор хаяж ' . self::MIN . ' тэмдэгт байна.';
        }
        if (mb_strlen($pw) > 128) {
            return 'Нууц үг хэт урт байна.';
        }
        if (preg_match('/^\d+$/', $pw)) {
            return 'Нууц үг зөвхөн тооноос бүрдэж болохгүй.';
        }
        return null;
    }

    /** normalizeLogin(): phone numbers typed with spaces/dashes/+976 become their 8 digits. */
    public static function normalizeLogin(string $v): string
    {
        $s = mb_strtolower(trim($v));
        if (preg_match('/^[+\d\s()-]+$/', $s)) {
            $d = preg_replace('/\D/', '', $s) ?? '';
            return strlen($d) > 8 ? substr($d, -8) : $d;
        }
        return $s;
    }
}
