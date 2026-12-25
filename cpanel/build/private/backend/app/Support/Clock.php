<?php

declare(strict_types=1);

namespace App\Support;

use DateTimeImmutable;
use DateTimeZone;

/**
 * Time helpers. Storage: UTC, millisecond precision (Prisma DateTime(3)).
 * Business rules: Asia/Ulaanbaatar (same as src/lib/format.ts ubDate/ubDayKey).
 * Tests can freeze time with Clock::freeze().
 */
final class Clock
{
    public const UB = 'Asia/Ulaanbaatar';
    private static ?DateTimeImmutable $frozen = null;

    public static function now(): DateTimeImmutable
    {
        return self::$frozen ?? new DateTimeImmutable('now', new DateTimeZone('UTC'));
    }

    public static function freeze(?DateTimeImmutable $at): void
    {
        self::$frozen = $at?->setTimezone(new DateTimeZone('UTC'));
    }

    public static function utc(): DateTimeZone
    {
        return new DateTimeZone('UTC');
    }

    public static function ubZone(): DateTimeZone
    {
        return new DateTimeZone(self::UB);
    }

    /** "Y-m-d H:i:s.v" in UTC for DATETIME(3) columns. */
    public static function db(?DateTimeImmutable $t = null): string
    {
        return ($t ?? self::now())->setTimezone(self::utc())->format('Y-m-d H:i:s.v');
    }

    /** Parse a DATETIME(3) value read from the database (UTC). */
    public static function fromDb(?string $v): ?DateTimeImmutable
    {
        if ($v === null || $v === '') {
            return null;
        }
        return new DateTimeImmutable($v, self::utc());
    }

    /** ISO-8601 for JSON (same shape as JavaScript Date.toISOString()). */
    public static function iso(?DateTimeImmutable $t): ?string
    {
        return $t?->setTimezone(self::utc())->format('Y-m-d\TH:i:s.v\Z');
    }

    public static function isoFromDb(?string $v): ?string
    {
        return self::iso(self::fromDb($v));
    }

    /** A wall-clock time in Ulaanbaatar → absolute instant (ubDate in format.ts). */
    public static function ub(int $y, int $m, int $d, int $h = 0, int $i = 0): DateTimeImmutable
    {
        return (new DateTimeImmutable('now', self::ubZone()))
            ->setDate($y, $m, $d)->setTime($h, $i, 0, 0)->setTimezone(self::utc());
    }

    /** "YYYY-MM-DD" of the instant in Ulaanbaatar (ubDayKey). */
    public static function ubDay(DateTimeImmutable $t): string
    {
        return $t->setTimezone(self::ubZone())->format('Y-m-d');
    }

    /** Ulaanbaatar weekday 0 = Sunday … 6 = Saturday (JavaScript getDay semantics). */
    public static function ubWeekday(DateTimeImmutable $t): int
    {
        return (int) $t->setTimezone(self::ubZone())->format('w');
    }

    /** "YYYY-MM-DD" + "HH:MM" in Ulaanbaatar → instant. */
    public static function at(string $day, string $hhmm): DateTimeImmutable
    {
        [$y, $m, $d] = array_map('intval', explode('-', $day));
        [$h, $i] = array_map('intval', explode(':', $hhmm));
        return self::ub($y, $m, $d, $h, $i);
    }

    public static function addDays(string $day, int $n): string
    {
        return (new DateTimeImmutable($day . ' 12:00:00', self::ubZone()))->modify(($n >= 0 ? '+' : '') . $n . ' days')->format('Y-m-d');
    }

    public static function isValidDay(string $day): bool
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $day)) {
            return false;
        }
        [$y, $m, $d] = array_map('intval', explode('-', $day));
        return checkdate($m, $d, $y);
    }

    /** Milliseconds since the epoch (JavaScript Date.getTime()). */
    public static function ms(?DateTimeImmutable $t = null): int
    {
        $t ??= self::now();
        return (int) $t->format('U') * 1000 + (int) $t->format('v');
    }

    /**
     * Parse "YYYY-MM-DDTHH:mm" (or "YYYY-MM-DD HH:mm") as Ulaanbaatar wall-clock
     * time (parseInputDateTime in src/lib/format.ts). Null when invalid.
     */
    public static function parseInput(?string $v): ?DateTimeImmutable
    {
        if ($v === null || !preg_match('/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/', trim($v), $m)) {
            return null;
        }
        [$y, $mo, $d, $h, $i] = array_map('intval', array_slice($m, 1));
        if ($mo < 1 || $mo > 12 || $d < 1 || $d > 31 || $h > 23 || $i > 59 || !checkdate($mo, $d, $y)) {
            return null;
        }
        return self::ub($y, $mo, $d, $h, $i);
    }
}
