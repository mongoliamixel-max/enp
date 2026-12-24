<?php

declare(strict_types=1);

namespace App\Automation;

use App\Integrations\Timely\Config as TimelyConfig;
use App\Integrations\Timely\Service as Timely;
use App\Integrations\Timely\TimelyError;
use App\Notifications\Outbox;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Settings;

/**
 * Attendance compliance (PHP version only — decision D3, capability matrix
 * docs/timely-capability-matrix.md). READ-ONLY towards Timely: it reads
 * GET /employees/attendance and never creates, approves or changes anything.
 *
 * Safety rules (never relaxed):
 *  - no verified local schedule  → SCHEDULE_NOT_VERIFIED (no default schedule is assumed)
 *  - API error / day missing     → DATA_UNAVAILABLE (missing data is not a violation)
 *  - requests unreadable         → UNVERIFIED (unknown leave is not "no leave")
 *  - a request exists that day   → HAS_REQUEST (approved/pending cannot be told apart)
 *  - night shift (end < start)   → UNVERIFIED for check-out (clock format undocumented)
 * Only VIOLATION rows may ever be notified, and only when compliance.notify=true
 * and compliance.dryRun=false.
 */
final class Compliance
{
    public const RULES = [
        'A' => ['label' => 'Ирсэн цаг дутуу', 'support' => 'AVAILABLE'],
        'B' => ['label' => 'Явсан цаг дутуу', 'support' => 'AVAILABLE'],
        'C' => ['label' => 'Бүтэн өдрийн бүртгэлгүй', 'support' => 'AVAILABLE'],
        'D' => ['label' => 'Олон өдрийн давтагдсан зөрчил', 'support' => 'AVAILABLE'],
        'E' => ['label' => 'Бүтэн долоо хоног бүртгэлгүй', 'support' => 'AVAILABLE'],
        'F' => ['label' => 'Хүлээгдэж буй чөлөөний хүсэлт → батлагч', 'support' => 'UNAVAILABLE', 'reason' => 'Timely OpenAPI хүсэлтийн жагсаалт, төлөв, батлагчийг өгдөггүй'],
        'G' => ['label' => 'Хүлээгдэж буй ирц засвар → батлагч', 'support' => 'UNAVAILABLE', 'reason' => 'Timely OpenAPI хүсэлтийн жагсаалт, төлөв, батлагчийг өгдөггүй'],
        'H' => ['label' => 'Ирц ↔ чөлөөний зөрчил', 'support' => 'UNAVAILABLE', 'reason' => 'Батлагдсан чөлөөг хүлээгдэж буйгаас ялгах баримтжуулсан талбар алга'],
        'I' => ['label' => 'Цагийн тайлан хаалтын сануулга', 'support' => 'PARTIAL', 'reason' => 'Зөвхөн баталгаажсан ирцийн зөрчилтэй ажилтныг жагсаана; хүлээгдэж буй хүсэлтийн хэсэг боломжгүй'],
    ];

    public const STATUS = [
        'VIOLATION' => 'Зөрчил (баталгаажсан)',
        'OK' => 'Хэвийн',
        'HAS_REQUEST' => 'Хүсэлт/чөлөөтэй',
        'UNVERIFIED' => 'Тодорхойгүй (шалгах шаардлагатай)',
        'DATA_UNAVAILABLE' => 'Мэдээлэл алга',
        'SCHEDULE_NOT_VERIFIED' => 'Хуваарь баталгаажаагүй',
        'NOT_WORKDAY' => 'Ажлын өдөр биш',
        'PENDING' => 'Хугацаа болоогүй',
    ];

    public const MAX_EMPLOYEES = 300;
    public const MAX_DAYS = 14;
    private const TEXT = [
        'A' => ['Ирсэн цаг бүртгэгдээгүй', ':date өдрийн ирсэн цаг Timely-д бүртгэгдээгүй байна. Шаардлагатай бол ирц засварын хүсэлт гаргана уу.'],
        'B' => ['Явсан цаг бүртгэгдээгүй', ':date өдрийн явсан цаг Timely-д бүртгэгдээгүй байна. Шаардлагатай бол ирц засварын хүсэлт гаргана уу.'],
        'C' => ['Ирцийн бүртгэл алга', ':date өдөр Timely-д ирц бүртгэгдээгүй байна. Шаардлагатай бол хүсэлт гаргана уу.'],
        'D' => ['Ирцийн бүртгэл олон өдөр дутуу', 'Сүүлийн 14 хоногт ирцийн бүртгэл хэд хэдэн удаа дутуу байна. Timely дээрээ шалгана уу.'],
        'E' => ['Долоо хоногийн ирц алга', ':date-с эхэлсэн долоо хоногт ирц бүртгэгдээгүй байна. Timely дээрээ шалгана уу.'],
    ];

    /** Is $date a working day of the schedule (and not a configured non-working date)? */
    public static function isWorkday(array $schedule, string $date, array $nonWorking): bool
    {
        if (in_array($date, $nonWorking, true)) {
            return false;
        }
        $w = (int) (new \DateTimeImmutable($date . ' 12:00:00', Clock::ubZone()))->format('w');
        return in_array($w, Attendance::parseWeekdays($schedule['weekdays']), true);
    }

    /**
     * Pure per-day decision for rules A/B/C.
     * @param array|null $day {date, clockIn, clockOut, requests: present|absent|unknown} or null
     * @param bool $apiError the Timely call for this employee failed
     * @return list<array{rule:string,status:string,detail:?string}>
     */
    public static function classifyDay(array $schedule, string $date, ?array $day, bool $apiError, \DateTimeImmutable $now, array $nonWorking): array
    {
        $out = fn (string $rule, string $status, ?string $detail = null) => ['rule' => $rule, 'status' => $status, 'detail' => $detail];
        if (!self::isWorkday($schedule, $date, $nonWorking)) {
            return [];
        }
        $night = $schedule['endTime'] <= $schedule['startTime'];
        $startDue = Clock::at($date, $schedule['startTime'])->modify('+' . (int) $schedule['graceMinutes'] . ' minutes');
        $endDue = Clock::at($night ? Clock::addDays($date, 1) : $date, $schedule['endTime'])->modify('+' . (int) $schedule['checkoutWaitMinutes'] . ' minutes');
        if ($now < $startDue) {
            return [$out('A', 'PENDING')];
        }
        $dayOver = $now >= $endDue;
        if ($apiError || !$day) {
            return [$out($dayOver ? 'C' : 'A', 'DATA_UNAVAILABLE', $apiError ? 'Timely API алдаа' : 'Тухайн өдрийн мэдээлэл ирээгүй')];
        }
        if ($day['requests'] === 'unknown') {
            return [$out($dayOver ? 'C' : 'A', 'UNVERIFIED', 'Хүсэлтийн мэдээлэл уншигдсангүй')];
        }
        if ($day['requests'] === 'present') {
            return [$out($dayOver ? 'C' : 'A', 'HAS_REQUEST')];
        }
        $in = !empty($day['clockIn']);
        $outRec = !empty($day['clockOut']);
        if (!$dayOver) {
            return [$out('A', $in ? 'OK' : 'VIOLATION', $in ? null : 'Ирсэн цаггүй (хуваарь ' . $schedule['startTime'] . ')')];
        }
        if (!$in && !$outRec) {
            return [$out('C', 'VIOLATION', 'Ирсэн, явсан цаг аль аль нь алга')];
        }
        $rows = [$out('A', $in ? 'OK' : 'VIOLATION', $in ? null : 'Ирсэн цаггүй')];
        if ($in && !$outRec) {
            $rows[] = $night ? $out('B', 'UNVERIFIED', 'Шөнийн ээлж: цагийн формат баримтжуулаагүй') : $out('B', 'VIOLATION', 'Явсан цаггүй (хуваарь ' . $schedule['endTime'] . ')');
        } else {
            $rows[] = $out('B', 'OK');
        }
        return $rows;
    }

    /** Preconditions (Mongolian reason or null). */
    public static function preconditions(): ?string
    {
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

    /** Employees with a verified schedule (active employee, linked to Timely). */
    private static function scheduledPeople(): array
    {
        return Db::all(
            "SELECT e.id, e.fullName, e.timelyEmployeeId, s.id AS scheduleId, s.name AS scheduleName, s.startTime, s.endTime, s.weekdays, s.graceMinutes, s.checkoutWaitMinutes
             FROM attendance_schedule_assignments a JOIN employees e ON e.id = a.employeeId JOIN attendance_schedules s ON s.id = a.scheduleId
             WHERE s.isActive = 1 AND e.isActive = 1 AND e.employmentStatus = 'ACTIVE' AND e.timelyEmployeeId IS NOT NULL
             ORDER BY e.fullName ASC LIMIT " . self::MAX_EMPLOYEES,
        );
    }

    /**
     * Evaluate a date range (≤ 14 days, not in the future). Read-only towards
     * Timely. Stores results unless $dryRun. Never notifies (see notify()).
     * @return array{ok:bool,message?:string,from:string,to:string,counts:array,rows:list<array>,apiCalls:int,unverifiedSchedules:int}
     */
    public static function evaluate(string $from, string $to, bool $dryRun, ?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $today = Clock::ubDay($now);
        $base = ['from' => $from, 'to' => $to, 'counts' => [], 'rows' => [], 'apiCalls' => 0, 'unverifiedSchedules' => 0];
        if (!Clock::isValidDay($from) || !Clock::isValidDay($to) || $from > $to) {
            return ['ok' => false, 'message' => 'Огноо буруу.'] + $base;
        }
        if ($to > $today) {
            return ['ok' => false, 'message' => 'Ирээдүйн өдрийг шалгах боломжгүй.'] + $base;
        }
        if (Clock::addDays($from, self::MAX_DAYS - 1) < $to) {
            return ['ok' => false, 'message' => 'Нэг удаад ' . self::MAX_DAYS . ' хоногоос ихгүй.'] + $base;
        }
        if ($blocked = self::preconditions()) {
            return ['ok' => false, 'message' => $blocked] + $base;
        }
        $nonWorking = Settings::jsonList(Settings::get('attendance.nonWorkingDates'));
        $people = self::scheduledPeople();
        $base['unverifiedSchedules'] = (int) Db::value(
            "SELECT COUNT(*) FROM employees e WHERE e.isActive = 1 AND e.employmentStatus = 'ACTIVE' AND e.timelyEmployeeId IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM attendance_schedule_assignments a JOIN attendance_schedules s ON s.id = a.scheduleId WHERE a.employeeId = e.id AND s.isActive = 1)",
        );
        $rows = [];
        $abort = null;
        foreach ($people as $p) {
            $days = [];
            $apiError = false;
            if ($abort) {
                $apiError = true;
            } else {
                try {
                    $base['apiCalls']++;
                    foreach (Timely::attendance((int) $p['timelyEmployeeId'], $from, $to)['days'] as $d) {
                        $days[$d['date']] = $d;
                    }
                } catch (\Throwable $e) {
                    $apiError = true; // never treated as missing attendance
                    if ($e instanceof TimelyError && in_array($e->kind, ['auth', 'scope', 'rate', 'config'], true)) {
                        $abort = $e;
                    }
                }
            }
            $byDate = [];
            for ($d = $from; $d <= $to; $d = Clock::addDays($d, 1)) {
                foreach (self::classifyDay($p, $d, $days[$d] ?? null, $apiError, $now, $nonWorking) as $r) {
                    if ($r['status'] === 'PENDING') {
                        continue;
                    }
                    $byDate[$d][] = $r['rule'] . ':' . $r['status'];
                    $rows[] = $r + ['employeeId' => $p['id'], 'employee' => $p['fullName'], 'workDate' => $d];
                }
            }
            // E: every scheduled workday of a completed Mon–Sun week inside the range is a confirmed C.
            for ($d = $from; $d <= $to; $d = Clock::addDays($d, 1)) {
                if ((int) (new \DateTimeImmutable($d . ' 12:00:00', Clock::ubZone()))->format('w') !== 1) {
                    continue;
                }
                $sunday = Clock::addDays($d, 6);
                if ($sunday > $to || $sunday >= $today) {
                    continue;
                }
                $work = 0;
                $allC = true;
                for ($x = $d; $x <= $sunday; $x = Clock::addDays($x, 1)) {
                    if (!self::isWorkday($p, $x, $nonWorking)) {
                        continue;
                    }
                    $work++;
                    if (!in_array('C:VIOLATION', $byDate[$x] ?? [], true)) {
                        $allC = false;
                    }
                }
                if ($work > 0 && $allC) {
                    $rows[] = ['rule' => 'E', 'status' => 'VIOLATION', 'detail' => "$work ажлын өдөр бүгд бүртгэлгүй", 'employeeId' => $p['id'], 'employee' => $p['fullName'], 'workDate' => $d];
                }
            }
        }
        if (!$dryRun) {
            foreach ($rows as $r) {
                self::store($r);
            }
            // D: repeated confirmed issues within the last 14 days (from stored rows).
            foreach (self::repeatOffenders($to) as $r) {
                self::store($r);
                $rows[] = $r;
            }
        } else {
            $counts = [];
            foreach ($rows as $r) {
                if ($r['status'] === 'VIOLATION' && in_array($r['rule'], ['A', 'B', 'C'], true)) {
                    $counts[$r['employeeId']][] = $r;
                }
            }
            $threshold = Settings::int(Settings::get('compliance.repeatThreshold'), 3, 2, 14);
            foreach ($counts as $empId => $list) {
                if (count($list) >= $threshold) {
                    $rows[] = ['rule' => 'D', 'status' => 'VIOLATION', 'detail' => count($list) . ' баталгаажсан зөрчил (14 хоног)', 'employeeId' => $empId, 'employee' => $list[0]['employee'], 'workDate' => $to];
                }
            }
        }
        foreach ($rows as $r) {
            $base['counts'][$r['status']] = ($base['counts'][$r['status']] ?? 0) + 1;
        }
        $base['rows'] = $rows;
        if ($abort) {
            return ['ok' => false, 'message' => 'Timely: ' . $abort->getMessage()] + $base;
        }
        return ['ok' => true] + $base;
    }

    /** @return list<array> D rows for employees at/over the threshold in the 14 days up to $to. */
    private static function repeatOffenders(string $to): array
    {
        $threshold = Settings::int(Settings::get('compliance.repeatThreshold'), 3, 2, 14);
        $rows = Db::all(
            "SELECT r.employeeId, e.fullName, COUNT(*) AS n FROM attendance_compliance_results r JOIN employees e ON e.id = r.employeeId
             WHERE r.status = 'VIOLATION' AND r.rule IN ('A','B','C') AND r.workDate BETWEEN ? AND ?
             GROUP BY r.employeeId, e.fullName HAVING COUNT(*) >= ?",
            [Clock::addDays($to, -13), $to, $threshold],
        );
        return array_map(fn ($r) => ['rule' => 'D', 'status' => 'VIOLATION', 'detail' => $r['n'] . ' баталгаажсан зөрчил (14 хоног)', 'employeeId' => $r['employeeId'], 'employee' => $r['fullName'], 'workDate' => $to], $rows);
    }

    private static function store(array $r): void
    {
        $now = Clock::db();
        $id = Db::value('SELECT id FROM attendance_compliance_results WHERE employeeId = ? AND workDate = ? AND rule = ?', [$r['employeeId'], $r['workDate'], $r['rule']]);
        if ($id) {
            Db::update('attendance_compliance_results', ['status' => $r['status'], 'detail' => $r['detail'] !== null ? mb_substr($r['detail'], 0, 500) : null], ['id' => $id], true);
            return;
        }
        Db::insert('attendance_compliance_results', [
            'employeeId' => $r['employeeId'], 'workDate' => $r['workDate'], 'rule' => $r['rule'], 'status' => $r['status'],
            'detail' => $r['detail'] !== null ? mb_substr($r['detail'], 0, 500) : null, 'createdAt' => $now, 'updatedAt' => $now,
        ]);
    }

    /**
     * Queue one notification per confirmed, not-yet-notified VIOLATION (A–E).
     * Only when compliance.notify=true and compliance.dryRun=false.
     */
    public static function notify(string $from, string $to): int
    {
        if (Settings::get('compliance.notify') !== 'true' || Settings::get('compliance.dryRun') !== 'false') {
            return 0;
        }
        $rows = Db::all(
            "SELECT r.id, r.employeeId, r.workDate, r.rule FROM attendance_compliance_results r JOIN employees e ON e.id = r.employeeId
             WHERE r.status = 'VIOLATION' AND r.notifiedAt IS NULL AND r.workDate BETWEEN ? AND ? AND e.isActive = 1 AND e.notificationsEnabled = 1 LIMIT 500",
            [$from, $to],
        );
        $n = 0;
        foreach ($rows as $r) {
            [$title, $body] = self::TEXT[$r['rule']] ?? self::TEXT['C'];
            Db::transaction(function () use ($r, $title, $body, &$n) {
                $n += Outbox::enqueue([[
                    'event' => 'ATTENDANCE_COMPLIANCE', 'employeeId' => $r['employeeId'], 'dedupeKey' => "CMP:{$r['rule']}:{$r['employeeId']}:{$r['workDate']}",
                    'source' => 'AUTOMATION', 'automationKey' => 'ATTENDANCE_COMPLIANCE', 'title' => $title, 'body' => str_replace(':date', $r['workDate'], $body),
                    'batchId' => "CMP:{$r['workDate']}", 'link' => '/notifications',
                ]]);
                Db::update('attendance_compliance_results', ['notifiedAt' => Clock::db()], ['id' => $r['id']], true);
            });
        }
        return $n;
    }

    /** Rule I (partial): employees with confirmed issues this month, on the configured close day. */
    public static function timesheetList(\DateTimeImmutable $now): ?array
    {
        $day = (int) Settings::get('compliance.timesheetCloseDay');
        if ($day < 1 || $day > 31) {
            return null;
        }
        $today = Clock::ubDay($now);
        if ((int) substr($today, 8, 2) !== $day) {
            return null;
        }
        return Db::all(
            "SELECT e.id, e.fullName, COUNT(*) AS issues FROM attendance_compliance_results r JOIN employees e ON e.id = r.employeeId
             WHERE r.status = 'VIOLATION' AND r.rule IN ('A','B','C') AND r.workDate BETWEEN ? AND ? GROUP BY e.id, e.fullName ORDER BY e.fullName",
            [substr($today, 0, 8) . '01', $today],
        );
    }

    /** Scheduler step: once a day after compliance.runAfter, evaluate the previous day (and the previous week on Mondays). */
    public static function scheduled(\DateTimeImmutable $now, bool $dryRun): array
    {
        $s = Settings::all();
        if ($s['compliance.enabled'] !== 'true') {
            return ['skipped' => 'Ирцийн хяналт идэвхгүй'];
        }
        $today = Clock::ubDay($now);
        if ($s['compliance.lastRunDate'] === $today) {
            return ['skipped' => 'Өнөөдөр шалгасан'];
        }
        $runAfter = preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $s['compliance.runAfter']) ? $s['compliance.runAfter'] : '10:00';
        if ($now < Clock::at($today, $runAfter)) {
            return ['skipped' => 'Шалгах цаг болоогүй'];
        }
        $yesterday = Clock::addDays($today, -1);
        $isMonday = Clock::ubWeekday($now) === 1;
        $from = $isMonday ? Clock::addDays($today, -7) : $yesterday;
        $r = self::evaluate($from, $yesterday, $dryRun, $now);
        $out = ['ok' => $r['ok'], 'from' => $from, 'to' => $yesterday, 'counts' => $r['counts'], 'apiCalls' => $r['apiCalls']] + (isset($r['message']) ? ['message' => $r['message']] : []);
        if ($dryRun) {
            return $out;
        }
        if ($r['ok']) {
            Settings::set('compliance.lastRunDate', $today);
            $out['notified'] = self::notify($from, $yesterday);
            if (($list = self::timesheetList($now)) !== null) {
                $out['timesheetIssues'] = count($list);
            }
        }
        return $out;
    }
}
