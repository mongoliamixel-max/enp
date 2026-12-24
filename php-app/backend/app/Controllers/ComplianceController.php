<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Actor;
use App\Automation\Attendance;
use App\Automation\Compliance;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Migrations;
use App\Support\Settings;
use App\Work\Directory;

/**
 * /api/management/compliance — attendance compliance (PHP only, admin only).
 * Local schedules and assignments are this app's own data; Timely is only read.
 */
final class ComplianceController
{
    private static function actor(Request $req): Actor
    {
        return $req->attrs['actor'];
    }

    private static function requireTables(): void
    {
        if (Migrations::pending()) {
            throw new HttpError('Ирцийн хяналтын хүснэгт үүсээгүй байна. backend/cron/migrate.php-г ажиллуулна уу (CPANEL_PHP_DEPLOYMENT_MN.md).', 409, 'MIGRATION_PENDING');
        }
    }

    private static function time(string $v): string
    {
        if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $v)) {
            throw new HttpError('Цагийг ЦЦ:ММ хэлбэрээр оруулна уу.');
        }
        return $v;
    }

    public static function page(Request $req): Response
    {
        $s = Settings::all();
        $pending = Migrations::pending();
        $base = [
            'migrationPending' => (bool) $pending,
            'rules' => array_map(fn ($k, $r) => ['key' => $k] + $r, array_keys(Compliance::RULES), Compliance::RULES),
            'statusLabels' => Compliance::STATUS,
            'settings' => [
                'enabled' => $s['compliance.enabled'] === 'true', 'dryRun' => $s['compliance.dryRun'] !== 'false', 'notify' => $s['compliance.notify'] === 'true',
                'runAfter' => $s['compliance.runAfter'], 'repeatThreshold' => Settings::int($s['compliance.repeatThreshold'], 3, 2, 14),
                'timesheetCloseDay' => $s['compliance.timesheetCloseDay'], 'lastRunDate' => $s['compliance.lastRunDate'],
            ],
            'blocked' => Compliance::preconditions(),
            'today' => Clock::ubDay(Clock::now()),
        ];
        if ($pending) {
            return Response::json($base + ['schedules' => [], 'assignments' => [], 'unassigned' => [], 'results' => [], 'departments' => []]);
        }
        $schedules = array_map(fn ($r) => [
            'id' => $r['id'], 'name' => $r['name'], 'startTime' => $r['startTime'], 'endTime' => $r['endTime'], 'weekdays' => Attendance::parseWeekdays($r['weekdays']),
            'graceMinutes' => (int) $r['graceMinutes'], 'checkoutWaitMinutes' => (int) $r['checkoutWaitMinutes'], 'isActive' => (bool) $r['isActive'], 'employees' => (int) $r['n'],
        ], Db::all('SELECT s.*, (SELECT COUNT(*) FROM attendance_schedule_assignments a WHERE a.scheduleId = s.id) AS n FROM attendance_schedules s ORDER BY s.isActive DESC, s.name ASC'));
        $assignments = array_map(fn ($r) => [
            'employeeId' => $r['employeeId'], 'employee' => $r['fullName'], 'department' => $r['dept'], 'scheduleId' => $r['scheduleId'], 'schedule' => $r['name'],
            'verifiedBy' => $r['verifier'], 'verifiedAt' => Clock::isoFromDb($r['verifiedAt']),
        ], Db::all(
            'SELECT a.*, e.fullName, d.name AS dept, s.name, v.fullName AS verifier FROM attendance_schedule_assignments a
             JOIN employees e ON e.id = a.employeeId LEFT JOIN departments d ON d.id = e.departmentId JOIN attendance_schedules s ON s.id = a.scheduleId
             LEFT JOIN employees v ON v.id = a.verifiedById WHERE e.isActive = 1 ORDER BY e.fullName ASC LIMIT 1000',
        ));
        $unassigned = Db::all(
            "SELECT e.id, e.fullName AS name, d.name AS department, e.departmentId, e.position FROM employees e LEFT JOIN departments d ON d.id = e.departmentId
             WHERE e.isActive = 1 AND e.employmentStatus = 'ACTIVE' AND e.timelyEmployeeId IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM attendance_schedule_assignments a WHERE a.employeeId = e.id) ORDER BY e.fullName ASC LIMIT 1000",
        );
        $status = (string) ($req->query('status') ?? 'VIOLATION');
        $w = 'r.workDate >= ?';
        $p = [Clock::addDays($base['today'], -30)];
        if (isset(Compliance::STATUS[$status])) {
            $w .= ' AND r.status = ?';
            $p[] = $status;
        }
        $results = array_map(fn ($r) => [
            'id' => $r['id'], 'employeeId' => $r['employeeId'], 'employee' => $r['fullName'], 'workDate' => $r['workDate'], 'rule' => $r['rule'],
            'status' => $r['status'], 'detail' => $r['detail'], 'notifiedAt' => Clock::isoFromDb($r['notifiedAt']),
        ], Db::all("SELECT r.*, e.fullName FROM attendance_compliance_results r JOIN employees e ON e.id = r.employeeId WHERE $w ORDER BY r.workDate DESC, e.fullName ASC LIMIT 500", $p));
        return Response::json($base + [
            'schedules' => $schedules, 'assignments' => $assignments, 'unassigned' => $unassigned, 'results' => $results, 'status' => $status,
            'timesheet' => Compliance::timesheetList(Clock::now()),
            'people' => Directory::pickerPeople(self::actor($req), 'automation'),
        ]);
    }

    public static function saveSchedule(Request $req): Response
    {
        self::requireTables();
        $a = self::actor($req);
        $name = trim($req->str('name', 120));
        if (mb_strlen($name) < 2) {
            throw new HttpError('Хуваарийн нэрийг бичнэ үү.');
        }
        $weekdays = array_values(array_unique(array_filter(array_map('intval', $req->list('weekdays')), fn ($d) => $d >= 0 && $d <= 6)));
        if (!$weekdays) {
            throw new HttpError('Ажлын өдрийг сонгоно уу.');
        }
        sort($weekdays);
        $data = [
            'name' => $name, 'startTime' => self::time($req->str('startTime')), 'endTime' => self::time($req->str('endTime')), 'weekdays' => implode(',', $weekdays),
            'graceMinutes' => Settings::int($req->str('graceMinutes'), 30, 0, 240), 'checkoutWaitMinutes' => Settings::int($req->str('checkoutWaitMinutes'), 120, 0, 720),
        ];
        $id = $req->str('id', 64);
        if ($id !== '') {
            if (!Db::value('SELECT 1 FROM attendance_schedules WHERE id = ?', [$id])) {
                throw HttpError::notFound('Хуваарь олдсонгүй.');
            }
            Db::update('attendance_schedules', $data, ['id' => $id], true);
        } else {
            $id = Db::insert('attendance_schedules', $data + ['isActive' => 1, 'createdById' => $a->id, 'createdAt' => Clock::db(), 'updatedAt' => Clock::db()]);
        }
        Audit::log($a->id, 'COMPLIANCE_SCHEDULE_SAVED', 'SETTINGS', $id, $data);
        return Response::ok('Хуваарийг хадгаллаа.');
    }

    public static function toggleSchedule(Request $req): Response
    {
        self::requireTables();
        $id = (string) $req->params['id'];
        $cur = Db::value('SELECT isActive FROM attendance_schedules WHERE id = ?', [$id]);
        if ($cur === null || $cur === false) {
            throw HttpError::notFound('Хуваарь олдсонгүй.');
        }
        Db::update('attendance_schedules', ['isActive' => $cur ? 0 : 1], ['id' => $id], true);
        Audit::log(self::actor($req)->id, 'COMPLIANCE_SCHEDULE_TOGGLED', 'SETTINGS', $id, ['isActive' => !$cur]);
        return Response::ok($cur ? 'Хуваарийг идэвхгүй болголоо.' : 'Хуваарийг идэвхжүүллээ.');
    }

    /** Assign (= verify) a schedule for employees, or remove their assignment (scheduleId empty). */
    public static function assign(Request $req): Response
    {
        self::requireTables();
        $a = self::actor($req);
        $ids = array_slice(array_values(array_unique($req->list('employeeIds'))), 0, 500);
        if (!$ids) {
            throw new HttpError('Ажилтан сонгоно уу.');
        }
        $scheduleId = $req->str('scheduleId', 64);
        if ($scheduleId !== '' && !Db::value('SELECT 1 FROM attendance_schedules WHERE id = ? AND isActive = 1', [$scheduleId])) {
            throw new HttpError('Идэвхтэй хуваарь сонгоно уу.');
        }
        if ($scheduleId !== '' && !$req->boolField('confirmVerified')) {
            throw new HttpError('Хуваарийг ажилтан бүрт шалгаж баталгаажуулснаа тэмдэглэнэ үү.');
        }
        $valid = array_column(Db::all('SELECT id FROM employees WHERE isActive = 1 AND id IN (' . Db::in($ids) . ')', $ids), 'id');
        Db::transaction(function () use ($valid, $scheduleId, $a) {
            $now = Clock::db();
            foreach ($valid as $eid) {
                if ($scheduleId === '') {
                    Db::run('DELETE FROM attendance_schedule_assignments WHERE employeeId = ?', [$eid]); // removes this app's own assignment row only
                    continue;
                }
                if (Db::value('SELECT 1 FROM attendance_schedule_assignments WHERE employeeId = ?', [$eid])) {
                    Db::update('attendance_schedule_assignments', ['scheduleId' => $scheduleId, 'verifiedById' => $a->id, 'verifiedAt' => $now], ['employeeId' => $eid], true);
                } else {
                    Db::insert('attendance_schedule_assignments', ['employeeId' => $eid, 'scheduleId' => $scheduleId, 'verifiedById' => $a->id, 'verifiedAt' => $now, 'createdAt' => $now, 'updatedAt' => $now], false);
                }
            }
        });
        Audit::log($a->id, 'COMPLIANCE_ASSIGNED', 'SETTINGS', $scheduleId ?: 'none', ['employees' => count($valid)]);
        return Response::ok($scheduleId === '' ? count($valid) . ' ажилтны хуваарийг хаслаа.' : count($valid) . ' ажилтанд хуваарь баталгаажууллаа.');
    }

    public static function saveSettings(Request $req): Response
    {
        $a = self::actor($req);
        $runAfter = self::time($req->str('runAfter') ?: '10:00');
        $close = trim($req->str('timesheetCloseDay', 2));
        if ($close !== '' && ((int) $close < 1 || (int) $close > 31)) {
            throw new HttpError('Хаалтын өдөр 1–31 байна.');
        }
        $enabled = $req->boolField('enabled');
        $dryRun = $req->boolField('dryRun');
        $notify = $req->boolField('notify');
        if ($notify && !$dryRun && $req->str('confirm') !== 'ИЛГЭЭХ') {
            throw new HttpError('Ажилтанд мэдэгдэл илгээхийг идэвхжүүлэхийн тулд ИЛГЭЭХ гэж бичнэ үү.');
        }
        Settings::set('compliance.enabled', $enabled ? 'true' : 'false', $a->id);
        Settings::set('compliance.dryRun', $dryRun ? 'true' : 'false', $a->id);
        Settings::set('compliance.notify', $notify ? 'true' : 'false', $a->id);
        Settings::set('compliance.runAfter', $runAfter, $a->id);
        Settings::set('compliance.repeatThreshold', (string) Settings::int($req->str('repeatThreshold'), 3, 2, 14), $a->id);
        Settings::set('compliance.timesheetCloseDay', $close === '' ? '' : (string) (int) $close, $a->id);
        Audit::log($a->id, 'COMPLIANCE_SETTINGS_CHANGED', 'SETTINGS', 'compliance', ['enabled' => $enabled, 'dryRun' => $dryRun, 'notify' => $notify]);
        return Response::ok('Тохиргоог хадгаллаа.');
    }

    /** Dry-run preview for a date range: reads Timely, stores nothing, sends nothing. */
    public static function preview(Request $req): Response
    {
        self::requireTables();
        $r = Compliance::evaluate($req->str('from', 10), $req->str('to', 10), true);
        Audit::log(self::actor($req)->id, 'COMPLIANCE_PREVIEW', 'SETTINGS', 'compliance', ['from' => $r['from'], 'to' => $r['to'], 'ok' => $r['ok'], 'counts' => $r['counts']]);
        if (!$r['ok'] && !$r['rows']) {
            throw new HttpError($r['message'] ?? 'Шалгаж чадсангүй.');
        }
        $msg = 'Урьдчилан харах (хадгалаагүй, илгээгээгүй): ' . (($r['counts']['VIOLATION'] ?? 0)) . ' баталгаажсан зөрчил, ' . (($r['counts']['UNVERIFIED'] ?? 0) + ($r['counts']['DATA_UNAVAILABLE'] ?? 0)) . ' тодорхойгүй.';
        return Response::json(['preview' => array_slice($r['rows'], 0, 500), 'counts' => $r['counts'], 'unverifiedSchedules' => $r['unverifiedSchedules'], 'warning' => $r['ok'] ? null : ($r['message'] ?? null)], 200, $msg);
    }
}
