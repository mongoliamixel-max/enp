<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Hosting compatibility report: PHP version, required/optional extensions,
 * writable storage and database reachability. Output contains names and
 * yes/no only — never values, credentials, paths or phpinfo().
 * The same extension list is used by public/enp-check.php (standalone copy).
 */
final class Compat
{
    public const MIN_PHP = '8.3.0';

    /** From `composer check-platform-reqs --no-dev`. */
    public const REQUIRED = [
        'ctype', 'curl', 'dom', 'fileinfo', 'gd', 'iconv', 'json', 'libxml', 'mbstring', 'openssl',
        'pdo', 'pdo_mysql', 'simplexml', 'xml', 'xmlreader', 'xmlwriter', 'zip', 'zlib',
    ];

    /** Faster Web Push encryption / better locale support; the app works without them. */
    public const OPTIONAL = ['gmp', 'bcmath', 'intl', 'sodium'];

    /** @return list<array{name:string,ok:bool,required:bool}> */
    public static function report(bool $withDb = true): array
    {
        $out = [['name' => 'PHP >= ' . self::MIN_PHP . ' (одоо ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . ')', 'ok' => version_compare(PHP_VERSION, self::MIN_PHP, '>='), 'required' => true]];
        foreach (self::REQUIRED as $e) {
            $out[] = ['name' => "ext-$e", 'ok' => extension_loaded($e), 'required' => true];
        }
        foreach (self::OPTIONAL as $e) {
            $out[] = ['name' => "ext-$e (заавал биш)", 'ok' => extension_loaded($e), 'required' => false];
        }
        $storage = dirname(__DIR__, 2) . '/storage';
        $out[] = ['name' => 'storage/ бичигдэх эрхтэй', 'ok' => is_dir($storage) && is_writable($storage), 'required' => true];
        $out[] = ['name' => '.env файл олдсон', 'ok' => Env::get('APP_SECRET') !== null || Env::get('DATABASE_URL') !== null || Env::get('DB_DATABASE') !== null, 'required' => true];
        if ($withDb) {
            $ok = false;
            try {
                $ok = (int) Db::value('SELECT 1') === 1;
            } catch (\Throwable) {
                $ok = false; // never print the driver message (may contain host/user)
            }
            $out[] = ['name' => 'Өгөгдлийн сантай холбогдох', 'ok' => $ok, 'required' => true];
            if ($ok) {
                $pending = [];
                try {
                    $pending = Migrations::pending();
                } catch (\Throwable) {
                }
                $out[] = ['name' => 'SQL migration бүгд хийгдсэн' . ($pending ? ' (дутуу: ' . count($pending) . ')' : ''), 'ok' => !$pending, 'required' => false];
            }
        }
        return $out;
    }
}
