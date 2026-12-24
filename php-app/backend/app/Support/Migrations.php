<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Applies the PHP version's own SQL migrations (database/migrations/*.sql).
 * NON-DESTRUCTIVE by construction: a file is refused before anything runs if
 * it contains DROP, TRUNCATE, DELETE, UPDATE, RENAME, REPLACE or an ALTER
 * that is not ADD. The Prisma-managed tables are never touched.
 */
final class Migrations
{
    private const FORBIDDEN = '/\b(DROP|TRUNCATE|DELETE|UPDATE|RENAME|REPLACE|GRANT|REVOKE)\b|\bALTER\s+TABLE\b(?![^;]*\bADD\b)/i';

    public static function dir(): string
    {
        return dirname(__DIR__, 2) . '/database/migrations';
    }

    /** @return list<string> statements without comments */
    public static function statements(string $sql): array
    {
        $sql = preg_replace('/^\s*--.*$/m', '', $sql) ?? '';
        return array_values(array_filter(array_map('trim', explode(';', $sql)), fn ($s) => $s !== ''));
    }

    public static function assertSafe(string $file, string $sql): void
    {
        foreach (self::statements($sql) as $stmt) {
            if (preg_match(self::FORBIDDEN, $stmt) || !preg_match('/^(CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS|CREATE\s+INDEX|INSERT\s+IGNORE|ALTER\s+TABLE)\b/i', $stmt)) {
                throw new \RuntimeException(basename($file) . ': устгах/өөрчлөх (destructive) SQL зөвшөөрөхгүй.');
            }
        }
    }

    /** @return list<string> versions not yet applied */
    public static function pending(): array
    {
        $files = glob(self::dir() . '/*.sql') ?: [];
        sort($files);
        $applied = [];
        try {
            $applied = array_flip(array_column(Db::all('SELECT version FROM schema_migrations'), 'version'));
        } catch (\Throwable) {
            // table does not exist yet: everything is pending
        }
        return array_values(array_filter(array_map(fn ($f) => basename($f, '.sql'), $files), fn ($v) => !isset($applied[$v])));
    }

    /** @return list<string> versions applied now */
    public static function apply(bool $dryRun = false): array
    {
        $done = [];
        foreach (self::pending() as $version) {
            $file = self::dir() . "/$version.sql";
            $sql = (string) file_get_contents($file);
            self::assertSafe($file, $sql);
            if ($dryRun) {
                $done[] = $version;
                continue;
            }
            foreach (self::statements($sql) as $stmt) {
                Db::pdo()->exec($stmt); // DDL auto-commits in MariaDB; every statement is idempotent
            }
            Db::run('INSERT IGNORE INTO schema_migrations (version, appliedAt) VALUES (?, ?)', [$version, Clock::db()]);
            $done[] = $version;
        }
        return $done;
    }
}
