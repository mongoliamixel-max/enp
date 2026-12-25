<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Admin-editable runtime settings in system_settings (port of
 * src/server/settings.ts). No secrets here: keys live only in the .env.
 */
final class Settings
{
    public const DEFAULTS = [
        'org.name' => 'Mixel',
        'timely.companyName' => '',
        'timely.lastApiSuccessAt' => '',
        'timely.lastApiErrorAt' => '',
        'timely.lastApiError' => '',
        'timely.scopes' => '',
        'timely.scopesCheckedAt' => '',
        'timely.checkedKeyHash' => '',
        'timely.lastSyncAt' => '',
        'timely.lastAttendanceAt' => '',
        'timely.attendanceCheck' => '',
        'timely.notificationsActivated' => 'false',
        'timely.notifyTestMode' => 'true',
        'timely.notifyAllowlist' => '[]',
        'timely.notifyPausedUntil' => '',
        'timely.notifyPauseReason' => '',
        'timely.quota' => '',
        'sync.autoEnabled' => 'false',
        'sync.intervalMinutes' => '15',
        'sync.autoDeactivate' => 'true',
        'sync.missingThreshold' => '2',
        'employees.requireTimely' => 'true',
        'attendance.nonWorkingDates' => '[]',
        'attendance.windowMinutes' => '60',
        'notify.dueSoonHours' => '24',
        'notify.confirmAbove' => '20',
        'notify.eventRules' => '{}',
        'btgt.autoEnabled' => 'true',
        'btgt.intervalMinutes' => '60',
        'btgt.overlapDays' => '2',
        'btgt.classificationMode' => 'AUTO',
        // Attendance compliance automation (PHP only, new — all off by default)
        'compliance.enabled' => 'false',
        'compliance.dryRun' => 'true',          // true: store results, never notify
        'compliance.notify' => 'false',         // notify employees about confirmed issues (needs dryRun=false)
        'compliance.runAfter' => '10:00',       // daily evaluation of the previous workday (UB time)
        'compliance.repeatThreshold' => '3',    // rule D: confirmed issues within 14 days
        'compliance.timesheetCloseDay' => '',   // rule I (partial): day of month, empty = off
        'compliance.lastRunDate' => '',
    ];

    public const NOTIFY_TEST_LIMIT = 5;

    /** @return array<string,string> */
    public static function all(): array
    {
        $out = self::DEFAULTS;
        foreach (Db::all('SELECT `key`, `value` FROM system_settings') as $r) {
            if (array_key_exists($r['key'], $out)) {
                $out[$r['key']] = (string) $r['value'];
            }
        }
        return $out;
    }

    /** Settings safe to send to an administrator's browser (no key fingerprint). */
    public static function publicView(?array $all = null): array
    {
        $all ??= self::all();
        unset($all['timely.checkedKeyHash']);
        return $all;
    }

    public static function get(string $key): string
    {
        if (!array_key_exists($key, self::DEFAULTS)) {
            throw new \InvalidArgumentException('Unknown setting ' . $key);
        }
        $v = Db::value('SELECT `value` FROM system_settings WHERE `key` = ?', [$key]);
        return $v === null || $v === false ? self::DEFAULTS[$key] : (string) $v;
    }

    public static function set(string $key, string $value, ?string $actorId = null): void
    {
        if (!array_key_exists($key, self::DEFAULTS)) {
            throw new \InvalidArgumentException('Unknown setting ' . $key);
        }
        Db::run(
            'INSERT INTO system_settings (`key`, `value`, updatedById, updatedAt) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), updatedById = VALUES(updatedById), updatedAt = VALUES(updatedAt)',
            [$key, $value, $actorId, Clock::db()],
        );
    }

    /** @return list<string> */
    public static function allowlist(): array
    {
        return array_slice(self::jsonList(self::get('timely.notifyAllowlist')), 0, self::NOTIFY_TEST_LIMIT);
    }

    public static function int(string $v, int $dflt, int $min, int $max): int
    {
        if (!preg_match('/^\s*[+-]?\d+/', $v, $m)) {
            return $dflt;
        }
        return max($min, min($max, (int) $m[0]));
    }

    /** A JSON array of strings, or [] for anything else. @return list<string> */
    public static function jsonList(?string $v): array
    {
        if (!$v) {
            return [];
        }
        $x = json_decode($v, true);
        return is_array($x) && array_is_list($x) ? array_values(array_filter($x, 'is_string')) : [];
    }
}
