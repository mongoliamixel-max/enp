<?php

declare(strict_types=1);

namespace App\Support;

use PDO;

/**
 * PDO access to the existing MariaDB/MySQL database (the schema Prisma created;
 * table and column names are unchanged). Prisma stored DateTime(3) values in
 * UTC, so the connection runs in UTC and Clock::db() formats with milliseconds.
 * Prepared statements only.
 */
final class Db
{
    private static ?PDO $pdo = null;

    public static function pdo(): PDO
    {
        if (self::$pdo === null) {
            $c = Env::database();
            $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $c['host'], $c['port'], $c['database']);
            self::$pdo = new PDO($dsn, $c['username'], $c['password'], [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
                PDO::ATTR_STRINGIFY_FETCHES => false,
            ]);
            self::$pdo->exec("SET time_zone = '+00:00', NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
        return self::$pdo;
    }

    /** Replace the connection (tests). */
    public static function use(?PDO $pdo): void
    {
        self::$pdo = $pdo;
    }

    public static function databaseName(): string
    {
        return (string) self::pdo()->query('SELECT DATABASE()')->fetchColumn();
    }

    /** @param array<string|int,mixed> $params */
    public static function run(string $sql, array $params = []): \PDOStatement
    {
        $st = self::pdo()->prepare($sql);
        foreach ($params as $k => $v) {
            $name = is_int($k) ? $k + 1 : (str_starts_with($k, ':') ? $k : ":$k");
            $st->bindValue($name, $v, match (true) {
                is_int($v) => PDO::PARAM_INT,
                is_bool($v) => PDO::PARAM_BOOL,
                $v === null => PDO::PARAM_NULL,
                default => PDO::PARAM_STR,
            });
        }
        $st->execute();
        return $st;
    }

    /** @return array<string,mixed>|null */
    public static function one(string $sql, array $params = []): ?array
    {
        $row = self::run($sql, $params)->fetch();
        return $row === false ? null : $row;
    }

    /** @return list<array<string,mixed>> */
    public static function all(string $sql, array $params = []): array
    {
        return self::run($sql, $params)->fetchAll();
    }

    public static function value(string $sql, array $params = []): mixed
    {
        $v = self::run($sql, $params)->fetchColumn();
        return $v === false ? null : $v;
    }

    /**
     * Insert a row. Fills what Prisma filled automatically and the database
     * does not: `id` (@default(uuid())) when $autoId, `createdAt`/`updatedAt`
     * via the caller (see Clock::db()). Column names are identifiers from our
     * own code, never user input; they are still validated.
     *
     * @param array<string,mixed> $data
     */
    public static function insert(string $table, array $data, bool $autoId = true): string
    {
        if ($autoId && !array_key_exists('id', $data)) {
            $data = ['id' => Uuid::v4()] + $data;
        }
        self::assertIdent($table);
        $cols = array_keys($data);
        array_walk($cols, [self::class, 'assertIdent']);
        $sql = sprintf(
            'INSERT INTO `%s` (%s) VALUES (%s)',
            $table,
            implode(', ', array_map(fn ($c) => "`$c`", $cols)),
            implode(', ', array_map(fn ($c) => ":$c", $cols)),
        );
        self::run($sql, $data);
        return (string) ($data['id'] ?? self::pdo()->lastInsertId());
    }

    /**
     * Update by primary key / simple equality WHERE. Sets `updatedAt` when $touch
     * (the 16 Prisma models with @updatedAt — see docs/php-migration-decisions.md).
     *
     * @param array<string,mixed> $data
     * @param array<string,mixed> $where
     */
    public static function update(string $table, array $data, array $where, bool $touch = false): int
    {
        if ($touch && !array_key_exists('updatedAt', $data)) {
            $data['updatedAt'] = Clock::db();
        }
        self::assertIdent($table);
        $params = [];
        $sets = [];
        foreach ($data as $c => $v) {
            self::assertIdent($c);
            $sets[] = "`$c` = :s_$c";
            $params["s_$c"] = $v;
        }
        $conds = [];
        foreach ($where as $c => $v) {
            self::assertIdent($c);
            if ($v === null) {
                $conds[] = "`$c` IS NULL";
            } else {
                $conds[] = "`$c` = :w_$c";
                $params["w_$c"] = $v;
            }
        }
        if (!$conds) {
            throw new \LogicException('update() WHERE-гүйгээр дуудагдахгүй.');
        }
        return self::run(sprintf('UPDATE `%s` SET %s WHERE %s', $table, implode(', ', $sets), implode(' AND ', $conds)), $params)->rowCount();
    }

    /**
     * Run $fn in a transaction (nested calls join the outer one — like
     * prisma.$transaction with a callback). Rolls back on any exception.
     *
     * @template T
     * @param callable():T $fn
     * @return T
     */
    public static function transaction(callable $fn): mixed
    {
        $pdo = self::pdo();
        if ($pdo->inTransaction()) {
            return $fn();
        }
        $pdo->beginTransaction();
        try {
            $result = $fn();
            $pdo->commit();
            return $result;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /** "?, ?, ?" placeholders for an IN (...) list. */
    public static function in(array $values): string
    {
        return $values ? implode(', ', array_fill(0, count($values), '?')) : 'NULL';
    }

    public static function isUniqueViolation(\Throwable $e): bool
    {
        return $e instanceof \PDOException && (($e->errorInfo[1] ?? null) === 1062);
    }

    private static function assertIdent(string $name): void
    {
        if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $name)) {
            throw new \InvalidArgumentException('Буруу нэр: ' . $name);
        }
    }
}
