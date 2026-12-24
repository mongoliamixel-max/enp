<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Environment configuration. Reads the private .env file (never inside the
 * public web root) and the process environment; the process environment wins.
 *
 * Location of the .env file, in order:
 *   1. MIXEL_ENV_FILE (absolute path)
 *   2. <private root>/.env   (private root = parent of backend/)
 *   3. <backend>/.env        (local development)
 *
 * Variable names are the same as in the Next.js application (.env.example).
 */
final class Env
{
    /** @var array<string,string> */
    private static array $vars = [];
    private static bool $loaded = false;

    public static function load(?string $file = null): void
    {
        self::$vars = [];
        $backend = dirname(__DIR__, 2);
        $candidates = array_filter([
            $file,
            getenv('MIXEL_ENV_FILE') ?: null,
            dirname($backend) . DIRECTORY_SEPARATOR . '.env',
            $backend . DIRECTORY_SEPARATOR . '.env',
        ]);
        foreach ($candidates as $path) {
            if (is_file($path) && is_readable($path)) {
                self::$vars = self::parse((string) file_get_contents($path));
                break;
            }
        }
        self::$loaded = true;
    }

    /** Minimal dotenv parser: KEY=value, quotes, inline comments after unquoted values. */
    public static function parse(string $text): array
    {
        $out = [];
        foreach (preg_split('/\R/', $text) ?: [] as $line) {
            $line = trim($line);
            if ($line === '' || str_starts_with($line, '#')) {
                continue;
            }
            if (str_starts_with($line, 'export ')) {
                $line = substr($line, 7);
            }
            $eq = strpos($line, '=');
            if ($eq === false) {
                continue;
            }
            $key = trim(substr($line, 0, $eq));
            if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $key)) {
                continue;
            }
            $value = trim(substr($line, $eq + 1));
            if ($value !== '' && ($value[0] === '"' || $value[0] === "'")) {
                $q = $value[0];
                $end = strpos($value, $q, 1);
                $value = $end === false ? substr($value, 1) : substr($value, 1, $end - 1);
                if ($q === '"') {
                    $value = str_replace(['\\n', '\\"'], ["\n", '"'], $value);
                }
            } else {
                $hash = strpos($value, ' #');
                if ($hash !== false) {
                    $value = rtrim(substr($value, 0, $hash));
                }
            }
            $out[$key] = $value;
        }
        return $out;
    }

    public static function get(string $key, ?string $default = null): ?string
    {
        if (!self::$loaded) {
            self::load();
        }
        $v = getenv($key);
        if ($v !== false && $v !== '') {
            return $v;
        }
        $v = self::$vars[$key] ?? null;
        return ($v === null || $v === '') ? $default : $v;
    }

    public static function bool(string $key, bool $default = false): bool
    {
        $v = self::get($key);
        return ($v === null || $v === '') ? $default : $v === 'true';
    }

    public static function int(string $key, int $default, int $min = PHP_INT_MIN, int $max = PHP_INT_MAX): int
    {
        $v = self::get($key);
        if ($v === null || !preg_match('/^-?\d+$/', $v)) {
            return $default;
        }
        return max($min, min($max, (int) $v));
    }

    /** Test helper. */
    public static function set(string $key, ?string $value): void
    {
        if (!self::$loaded) {
            self::load();
        }
        if ($value === null) {
            unset(self::$vars[$key]);
            putenv($key);
        } else {
            self::$vars[$key] = $value;
            putenv("$key=$value");
        }
    }

    public static function isProduction(): bool
    {
        return in_array(self::get('APP_ENV', 'development'), ['production', 'prod'], true);
    }

    /** Seeded demo accounts are hidden from selectors unless SHOW_TEST_ACCOUNTS=true outside production. */
    public static function showTestAccounts(): bool
    {
        return !self::isProduction() && self::get('SHOW_TEST_ACCOUNTS') === 'true';
    }

    /**
     * Database settings. DATABASE_URL (mysql://user:pass@host:port/db, URL-encoded
     * credentials — the format Prisma used) takes precedence; otherwise
     * DB_HOST / DB_PORT / DB_DATABASE / DB_USERNAME / DB_PASSWORD.
     *
     * @return array{host:string,port:int,database:string,username:string,password:string}
     */
    public static function database(?string $url = null): array
    {
        $url ??= self::get('DATABASE_URL');
        if ($url) {
            $p = parse_url($url);
            if ($p === false || !in_array($p['scheme'] ?? '', ['mysql', 'mariadb'], true) || empty($p['host']) || empty($p['path'])) {
                throw new \RuntimeException('DATABASE_URL нь mysql://user:pass@host:port/database хэлбэртэй байх ёстой.');
            }
            return [
                'host' => $p['host'],
                'port' => (int) ($p['port'] ?? 3306),
                'database' => rawurldecode(ltrim($p['path'], '/')),
                'username' => rawurldecode($p['user'] ?? ''),
                'password' => rawurldecode($p['pass'] ?? ''),
            ];
        }
        $db = self::get('DB_DATABASE');
        if (!$db) {
            throw new \RuntimeException('Өгөгдлийн сангийн тохиргоо алга: DATABASE_URL эсвэл DB_DATABASE.');
        }
        return [
            'host' => self::get('DB_HOST', 'localhost'),
            'port' => self::int('DB_PORT', 3306, 1, 65535),
            'database' => $db,
            'username' => self::get('DB_USERNAME', ''),
            'password' => self::get('DB_PASSWORD', ''),
        ];
    }

    public static function appUrl(): string
    {
        return rtrim(self::get('APP_PUBLIC_URL') ?? self::get('APP_URL', 'http://localhost:8000'), '/');
    }
}
