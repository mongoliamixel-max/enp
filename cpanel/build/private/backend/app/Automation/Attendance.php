<?php

declare(strict_types=1);

namespace App\Automation;

use App\Integrations\Timely\Config as TimelyConfig;
use App\Integrations\Timely\Service as Timely;
use App\Integrations\Timely\TimelyError;
use App\Notifications\Outbox;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;
use App\Support\Settings;

/**
 * Automatic attendance reminders (missing check-in / check-out) — port of
 * src/server/automation/attendance.ts with identical safety rules:
 * a reminder is sent ONLY when the rule is enabled, TIMELY_AUTOMATION_ENABLED
 * is on, (live) attendance:read was verified, today is a workday, we are inside
 * the stage window, FRESH attendance for today was read, the day has no request
 * of any kind and its request data is readable, and the clock time is still
 * missing. A failed/rate-limited API call NEVER counts as missing attendance.
 * A unique key (rule, employee, day, stage) prevents a second reminder.
 * Nothing is ever written to Timely.
 */
final class Attendance
{
    public const RULES = ['ATTENDANCE_CHECK_IN', 'ATTENDANCE_CHECK_OUT'];
    private const TIME_RE = '/^([01]\d|2[0-3]):([0-5]\d)$/';
    private const MAX_CALLS_PER_RUN = 400;
    private const FINAL = ['RECORDED', 'HAS_REQUEST', 'NO_CHECK_IN'];

    public const SKIP_LABELS = [
        'RECORDED' => 'цаг бүртгэгдсэн',
        'HAS_REQUEST' => 'хүсэлт/чөлөөтэй',
        'REQUESTS_UNREADABLE' => 'хүсэлтийн мэдээлэл тодорхойгүй',
        'NO_CHECK_IN' => 'ирсэн цаггүй',
        'NO_DATA' => 'өнөөдрийн ирц алга',
        'API_ERROR' => 'Timely алдаа',
        'NOT_IN_TIMELY' => 'Timely-д олдсонгүй',
        'NOT_CHECKED' => 'шалгаагүй',
        'CALL_LIMIT' => 'хязгаар',
        'ALREADY_SENT' => 'өмнө илгээсэн',
    ];

    /** @return list<int> */
    public static function parseWeekdays(?string $v): array
    {
        $out = [];
        foreach (explode(',', (string) $v) as $x) {
            if (preg_match('/^\s*-?\d+/', $x)) {
                $n = (int) $x;
                if ($n >= 0 && $n <= 6) {
                    $out[$n] = $n;
                }
            }
        }
        return array_values($out);
    }

    /** Which stage (if any) may run now. Stage 1 never runs once stage 2's time has come. */
    public static function dueStage(array $rule, \DateTimeImmutable $now, int $windowMinutes): ?array
    {
        $first = $rule['firstTime'] ?? null;
        if (!$first || !preg_match(self::TIME_RE, $first)) {
            return null;
        }
        $day = Clock::ubDay($now);
        $t1 = Clock::at($day, $first);
        $second = $rule['secondTime'] ?? null;
        $t2 = $second && preg_match(self::TIME_RE, $second) ? Clock::at($day, $second) : null;
        $win = $windowMinutes * 60_000;
        $n = Clock::ms($now);
        if ($t2 && $t2 > $t1 && $now >= $t2 && $n < Clock::ms($t2) + $win) {
            return ['stage' => 2, 'at' => $t2];
        }
        $end1 = min(Clock::ms($t1) + $win, $t2 && $t2 > $t1 ? Clock::ms($t2) : PHP_INT_MAX);
        if ($now >= $t1 && $n < $end1) {
            return ['stage' => 1, 'at' => $t1];
        }
        return null;
    }

    /** Pure decision for one employee-day. null = remind, otherwise a skip reason. */
    public static function decide(string $rule, ?array $day): ?string
    {
        if (!$day) {
            return 'NO_DATA';
        }
        if ($day['requests'] === 'unknown') {
            return 'REQUESTS_UNREADABLE';
        }
        if ($day['requests'] === 'present') {
            return 'HAS_REQUEST';
        }
        if ($rule === 'ATTENDANCE_CHECK_IN') {
            return $day['clockIn'] ? 'RECORDED' : null;
        }
        if (!$day['clockIn']) {
            return 'NO_CHECK_IN';
        }
        return $day['clockOut'] ? 'RECORDED' : null;
    }

    private static function inScopeEmployees(array $rule): array
    {
        $sql = "SELECT id, timelyEmployeeId FROM employees WHERE isActive = 1 AND employmentStatus = 'ACTIVE' AND notificationsEnabled = 1 AND timelyEmployeeId IS NOT NULL";
        $p = [];
        if (!Env::showTestAccounts() && !TimelyConfig::isMock()) {
            $sql .= " AND isTestParticipant = 0 AND dataSource NOT IN ('MOCK','TEST')";
        }
        if ($rule['scope'] === 'DEPARTMENTS') {
            $ids = Settings::jsonList($rule['departmentIds']);
            if (!$ids) {
                return [];
            }
            $sql .= ' AND departmentId IN (' . Db::in($ids) . ')';
            $p = array_merge($p, $ids);
        }
        if ($rule['scope'] === 'EMPLOYEES') {
            $ids = Settings::jsonList($rule['employeeIds']);
            if (!$ids) {
                return [];
            }
            $sql .= ' AND id IN (' . Db::in($ids) . ')';
            $p = array_merge($p, $ids);
        }
        return Db::all($sql, $p);
    }

    /** Preconditions that do not depend on the clock (Mongolian reason or null). */
    public static function preconditions(array $rule, bool $preview = false): ?string
    {
        if (!$preview && !$rule['enabled']) {
            return 'Автоматжуулалт идэвхгүй';
        }
        if (!$preview && !TimelyConfig::env()['automationEnabled']) {
            return 'Сервер дээр TIMELY_AUTOMATION_ENABLED=false';
        }
        if (!TimelyConfig::isMock()) {
            if (!Timely::hasScope('attendance:read')) {
                return 'Timely түлхүүрт attendance:read эрх алга';
            }
            $check = json_decode(Settings::get('timely.attendanceCheck') ?: 'null', true);
            if (!is_array($check) || empty($check['ok'])) {
                return '«Ирцийн мэдээлэл шалгах» амжилттай болоогүй байна';
            }
        }
        return null;
    }

    /**
     * @param array{dryRun?:bool,forceStage?:int,ignoreEnabled?:bool} $opts
     */
    public static function run(string $key, ?\DateTimeImmutable $now = null, array $opts = []): array
    {
        $now ??= Clock::now();
        $dry = !empty($opts['dryRun']);
        if ((!empty($opts['forceStage']) || !empty($opts['ignoreEnabled'])) && !$dry) {
            throw new \LogicException('forceStage/ignoreEnabled require dryRun');
        }
        $summary = ['rule' => $key, 'status' => 'SKIPPED', 'candidates' => 0, 'reminded' => 0, 'skipped' => [], 'apiCalls' => 0];
        $rule = Db::one('SELECT * FROM automation_rules WHERE `key` = ?', [$key]);
        if (!$rule) {
            return $summary + ['reason' => 'Тохиргоо олдсонгүй'];
        }
        if ($blocked = self::preconditions($rule, !empty($opts['ignoreEnabled']))) {
            return $summary + ['reason' => $blocked];
        }
        $s = Settings::all();
        $date = Clock::ubDay($now);
        $summary['date'] = $date;
        if (!in_array(Clock::ubWeekday($now), self::parseWeekdays($rule['weekdays']), true)) {
            return $summary + ['reason' => 'Ажлын өдөр биш'];
        }
        if (in_array($date, Settings::jsonList($s['attendance.nonWorkingDates']), true)) {
            return $summary + ['reason' => 'Амралтын өдөр (тохиргоо)'];
        }
        $due = !empty($opts['forceStage'])
            ? ['stage' => (int) $opts['forceStage'], 'at' => $now]
            : self::dueStage($rule, $now, Settings::int($s['attendance.windowMinutes'], 60, 10, 240));
        if (!$due) {
            return $summary + ['reason' => 'Сануулгын цаг биш'];
        }
        $summary['stage'] = $due['stage'];
        $title = $due['stage'] === 1 ? $rule['title1'] : ($rule['title2'] ?: $rule['title1']);
        $body = $due['stage'] === 1 ? $rule['body1'] : ($rule['body2'] ?: $rule['body1']);

        $people = self::inScopeEmployees($rule);
        $existing = [];
        if ($people) {
            $ids = array_column($people, 'id');
            foreach (Db::all('SELECT employeeId, stage, status FROM attendance_reminder_events WHERE ruleKey = ? AND workDate = ? AND employeeId IN (' . Db::in($ids) . ')', array_merge([$key, $date], $ids)) as $e) {
                $existing[$e['employeeId'] . ':' . $e['stage']] = $e['status'];
            }
        }
        $candidates = array_values(array_filter($people, function ($p) use ($existing, $due) {
            if (isset($existing[$p['id'] . ':' . $due['stage']])) {
                return false;
            }
            if ($due['stage'] === 2) {
                return ($existing[$p['id'] . ':1'] ?? null) === 'QUEUED';
            }
            return true;
        }));
        $summary['candidates'] = count($candidates);
        $bump = function (string $r) use (&$summary): void {
            $summary['skipped'][$r] = ($summary['skipped'][$r] ?? 0) + 1;
        };

        $abort = null;
        foreach ($candidates as $p) {
            if ($abort) {
                $bump('NOT_CHECKED');
                continue;
            }
            if ($summary['apiCalls'] >= self::MAX_CALLS_PER_RUN) {
                $bump('CALL_LIMIT');
                continue;
            }
            $day = null;
            try {
                $summary['apiCalls']++;
                $r = Timely::attendance((int) $p['timelyEmployeeId'], $date);
                foreach ($r['days'] as $d) {
                    if ($d['date'] === $date) {
                        $day = $d;
                        break;
                    }
                }
            } catch (\Throwable $e) {
                // Never treat an API failure as missing attendance.
                if ($e instanceof TimelyError && in_array($e->kind, ['auth', 'scope', 'rate', 'config'], true)) {
                    $abort = $e;
                }
                $bump($e instanceof TimelyError && $e->kind === 'not_found' ? 'NOT_IN_TIMELY' : 'API_ERROR');
                continue;
            }
            $reason = self::decide($key, $day);
            if ($reason) {
                $bump($reason);
                if (in_array($reason, self::FINAL, true) && !$dry) {
                    try {
                        Db::insert('attendance_reminder_events', ['ruleKey' => $key, 'employeeId' => $p['id'], 'workDate' => $date, 'stage' => $due['stage'], 'status' => 'SKIPPED', 'reason' => $reason, 'createdAt' => Clock::db()]);
                    } catch (\Throwable $e) {
                        if (!Db::isUniqueViolation($e)) {
                            throw $e;
                        }
                    }
                }
                continue;
            }
            if ($dry) {
                $summary['reminded']++;
                continue;
            }
            $dedupeKey = "ATT:$key:{$p['id']}:$date:{$due['stage']}";
            try {
                Db::transaction(function () use ($key, $p, $date, $due, $dedupeKey, $title, $body) {
                    Db::insert('attendance_reminder_events', ['ruleKey' => $key, 'employeeId' => $p['id'], 'workDate' => $date, 'stage' => $due['stage'], 'status' => 'QUEUED', 'dedupeKey' => $dedupeKey, 'createdAt' => Clock::db()]);
                    Outbox::enqueue([[
                        'event' => $key, 'employeeId' => $p['id'], 'dedupeKey' => $dedupeKey, 'source' => 'AUTOMATION', 'automationKey' => $key,
                        'title' => $title, 'body' => $body, 'batchId' => "ATT:$key:$date:{$due['stage']}", 'scheduledFor' => $due['at'],
                    ]]);
                });
                $summary['reminded']++;
            } catch (\Throwable $e) {
                if (Db::isUniqueViolation($e)) {
                    $bump('ALREADY_SENT');
                } else {
                    throw $e;
                }
            }
        }
        if ($abort) {
            $summary['status'] = 'ERROR';
            $summary['reason'] = $abort->getMessage();
        } else {
            $summary['status'] = 'OK';
        }
        if ($summary['apiCalls'] > 0 && !$abort && ($summary['skipped']['API_ERROR'] ?? 0) !== $summary['apiCalls']) {
            Settings::set('timely.lastAttendanceAt', Clock::iso($now));
        }
        return $summary;
    }

    /** Store the result on the rule (counts only — no names). */
    public static function recordRun(string $key, array $summary, \DateTimeImmutable $now): void
    {
        Db::update('automation_rules', [
            'lastRunAt' => Clock::db($now), 'lastRunStatus' => $summary['status'],
            'lastRunSummary' => mb_substr(json_encode($summary, JSON_UNESCAPED_UNICODE), 0, 4000),
        ], ['key' => $key], true);
    }

    /** Next time a stage of this rule will be considered (settings card). */
    public static function nextRun(array $rule, \DateTimeImmutable $now, array $nonWorking): ?\DateTimeImmutable
    {
        if (!$rule['enabled'] || !$rule['firstTime'] || !preg_match(self::TIME_RE, $rule['firstTime'])) {
            return null;
        }
        $days = self::parseWeekdays($rule['weekdays']);
        for ($i = 0; $i < 14; $i++) {
            $probe = $now->modify("+$i days");
            $day = Clock::ubDay($probe);
            if (!in_array(Clock::ubWeekday($probe), $days, true) || in_array($day, $nonWorking, true)) {
                continue;
            }
            foreach ([$rule['firstTime'], $rule['secondTime']] as $t) {
                if (!$t || !preg_match(self::TIME_RE, $t)) {
                    continue;
                }
                $at = Clock::at($day, $t);
                if ($at > $now) {
                    return $at;
                }
            }
        }
        return null;
    }
}
