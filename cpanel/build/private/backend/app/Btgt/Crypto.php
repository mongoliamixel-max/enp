<?php

declare(strict_types=1);

namespace App\Btgt;

/**
 * AES-256-GCM for the persisted BTGT session (src/server/btgt/crypto.ts).
 * The key comes from BTGT_SESSION_ENCRYPTION_KEY (outside the database).
 * Format "v2.<iv>.<tag>.<data>" with an HKDF-SHA256 key: PHP has no native
 * scrypt, so a "v1" session written by the old Node runner cannot be read —
 * it is treated as "no session" and the configured account logs in again
 * (documented in docs/php-migration-decisions.md). Nothing is lost.
 */
final class Crypto
{
    private const VERSION = 'v2';

    private static function key(string $secret): string
    {
        return hash_hkdf('sha256', $secret, 32, 'mixel-btgt-session');
    }

    public static function encrypt(string $plain, string $secret): string
    {
        if (strlen($secret) < 16) {
            throw new \InvalidArgumentException('BTGT_SESSION_ENCRYPTION_KEY must be at least 16 characters');
        }
        $iv = random_bytes(12);
        $tag = '';
        $data = openssl_encrypt($plain, 'aes-256-gcm', self::key($secret), OPENSSL_RAW_DATA, $iv, $tag);
        if ($data === false) {
            throw new \RuntimeException('encryption failed');
        }
        return implode('.', [self::VERSION, base64_encode($iv), base64_encode($tag), base64_encode($data)]);
    }

    /** null when tampered with, written with another key, or in the old v1 format. */
    public static function decrypt(string $payload, string $secret): ?string
    {
        $p = explode('.', $payload);
        if (count($p) !== 4 || $p[0] !== self::VERSION || strlen($secret) < 16) {
            return null;
        }
        [, $iv, $tag, $data] = $p;
        $out = openssl_decrypt((string) base64_decode($data, true), 'aes-256-gcm', self::key($secret), OPENSSL_RAW_DATA, (string) base64_decode($iv, true), (string) base64_decode($tag, true));
        return $out === false ? null : $out;
    }
}
