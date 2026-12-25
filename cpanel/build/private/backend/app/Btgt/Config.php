<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Env;

/**
 * BTGT GPS configuration (port of src/server/btgt/config.ts). Credentials
 * live ONLY in the private .env (one organisation account); nothing here
 * reaches the browser. Production writes are disabled in code.
 */
final class Config
{
    public const DEFAULT_ALLOWED_HOSTS = ['app.gps.mn'];

    private static function int(?string $v, int $d, int $min, int $max): int
    {
        return $v !== null && preg_match('/^\s*-?\d+/', $v) ? max($min, min($max, (int) $v)) : $d;
    }

    public static function env(): array
    {
        $baseUrl = rtrim(trim((string) (Env::get('BTGT_BASE_URL') ?: 'https://app.gps.mn')), '/');
        $extra = array_filter(array_map(fn ($h) => strtolower(trim($h)), explode(',', (string) Env::get('BTGT_ALLOWED_HOSTS', ''))));
        $uf = trim((string) Env::get('BTGT_USERNAME_FIELD', ''));
        $pf = trim((string) Env::get('BTGT_PASSWORD_FIELD', ''));
        return [
            'baseUrl' => $baseUrl,
            'allowedHosts' => array_values(array_unique([...self::DEFAULT_ALLOWED_HOSTS, ...$extra])),
            'username' => trim((string) Env::get('BTGT_USERNAME', '')),
            'password' => (string) Env::get('BTGT_PASSWORD', ''),
            'loginUrl' => trim((string) Env::get('BTGT_LOGIN_URL', '')),
            'loginMode' => trim((string) Env::get('BTGT_LOGIN_MODE', 'form')) === 'ajax-json' ? 'ajax-json' : 'form',
            'loginPageUrl' => trim((string) (Env::get('BTGT_LOGIN_PAGE_URL') ?: $baseUrl)),
            'usernameField' => $uf !== '' ? $uf : 'username',
            'usernameOverride' => $uf !== '',
            'passwordField' => $pf !== '' ? $pf : 'password',
            'passwordOverride' => $pf !== '',
            'batchSize' => self::int(Env::get('BTGT_SYNC_BATCH_SIZE'), 10, 1, 100),
            'timeoutMs' => self::int(Env::get('BTGT_REQUEST_TIMEOUT_MS'), 30_000, 2_000, 120_000),
            'delayMs' => self::int(Env::get('BTGT_REQUEST_DELAY_MS'), 1_000, 0, 30_000),
            'sessionKey' => (string) Env::get('BTGT_SESSION_ENCRYPTION_KEY', ''),
            'orderTableSelector' => trim((string) Env::get('BTGT_ORDER_TABLE_SELECTOR', '')),
            'explorerPages' => self::explorerPages(Env::get('BTGT_EXPLORER_PAGES')),
            'writeEnabled' => false,
            'writeRequested' => strtolower(trim((string) Env::get('BTGT_WRITE_ENABLED', ''))) === 'true',
        ];
    }

    /** "/a/b, /c" -> ["/a/b", "/c"]; anything with a query, "..", or not starting with "/" is dropped. */
    public static function explorerPages(?string $raw): array
    {
        $out = [];
        foreach (explode(',', (string) $raw) as $part) {
            $p = trim($part);
            if (!str_starts_with($p, '/') || str_contains($p, '?') || str_contains($p, '#') || strlen($p) > 200) {
                continue;
            }
            $d = strtolower(rawurldecode($p));
            if (!mb_check_encoding($d, 'UTF-8') || str_contains($d, '..') || preg_match('/\s/', $d)) {
                continue;
            }
            $out[$d] = true;
            if (count($out) >= 10) {
                break;
            }
        }
        return array_keys($out);
    }

    /** What is missing before a login can be attempted. */
    public static function missing(?array $e = null): array
    {
        $e ??= self::env();
        $out = [];
        if ($e['username'] === '') {
            $out[] = 'BTGT_USERNAME';
        }
        if ($e['password'] === '') {
            $out[] = 'BTGT_PASSWORD';
        }
        if (strlen($e['sessionKey']) < 16) {
            $out[] = 'BTGT_SESSION_ENCRYPTION_KEY';
        }
        return $out;
    }

    /** Secrets that must never appear in logs or messages. */
    public static function secrets(): array
    {
        $e = self::env();
        return array_values(array_filter([$e['username'], $e['password'], $e['sessionKey']], fn ($s) => strlen($s) >= 4));
    }
}
