<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Auth\Passwords;
use App\Automation\Compliance;
use App\Integrations\Timely\Mock;
use App\Jobs\Scheduler;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;
use App\Support\Migrations;
use App\Support\Settings;
use Tests\DbTestCase;

/**
 * Attendance compliance (PHP only): local verified schedules, rules A–E,
 * the "missing data is never a violation" guarantees, dry run, notification
 * gating, and the non-destructive migration guard. Uses the labelled Timely
 * MOCK only — no network, nothing is written to Timely.
 */
final class ComplianceTest extends DbTestCase
{
    private const SCHEDULE = ['startTime' => '09:00', 'endTime' => '18:00', 'weekdays' => '1,2,3,4,5', 'graceMinutes' => 30, 'checkoutWaitMinutes' => 120];
    private string $admin;
    private string $schedule;

    protected function setUp(): void
    {
        parent::setUp();
        Env::set('TIMELY_API_KEY', null);
        Env::set('TIMELY_MOCK', null);
        Mock::reset();
        $dept = $this->mkDept('Борлуулалт');
        $this->admin = $this->mkEmp('Админ', ['SYSTEM_ADMIN'], ['departmentId' => $dept, 'loginName' => 'admin', 'passwordHash' => Passwords::hash('Admin-pass-1', 4)]);
        $this->schedule = Db::insert('attendance_schedules', ['name' => 'Өдрийн ээлж', 'isActive' => 1, 'createdAt' => Clock::db(), 'updatedAt' => Clock::db()] + self::SCHEDULE);
        // Wednesday 2026-12-23 12:00 Ulaanbaatar
        Clock::freeze(Clock::ub(2026, 12, 23, 12, 0));
    }

    protected function tearDown(): void
    {
        Mock::reset();
        parent::tearDown();
    }

    private function emp(string $name, int $worker, bool $assign = true): string
    {
        $id = $this->mkEmp($name, [], ['timelyEmployeeId' => (string) $worker]);
        if ($assign) {
            Db::insert('attendance_schedule_assignments', ['employeeId' => $id, 'scheduleId' => $this->schedule, 'verifiedById' => $this->admin, 'verifiedAt' => Clock::db(), 'createdAt' => Clock::db(), 'updatedAt' => Clock::db()], false);
        }
        return $id;
    }

    private static function statuses(array $rows, string $emp): array
    {
        $out = [];
        foreach ($rows as $r) {
            if ($r['employeeId'] === $emp) {
                $out[] = $r['workDate'] . ' ' . $r['rule'] . ':' . $r['status'];
            }
        }
        sort($out);
        return $out;
    }

    public function testClassifyDayNeverTurnsUnknownIntoViolation(): void
    {
        $s = self::SCHEDULE;
        $now = Clock::ub(2026, 12, 23, 23, 0);
        $c = fn (?array $day, bool $err = false) => array_map(fn ($r) => $r['rule'] . ':' . $r['status'], Compliance::classifyDay($s, '2026-12-23', $day, $err, $now, []));
        $this->assertSame(['C:DATA_UNAVAILABLE'], $c(null));
        $this->assertSame(['C:DATA_UNAVAILABLE'], $c(null, true));
        $this->assertSame(['C:UNVERIFIED'], $c(['clockIn' => null, 'clockOut' => null, 'requests' => 'unknown']));
        $this->assertSame(['C:HAS_REQUEST'], $c(['clockIn' => null, 'clockOut' => null, 'requests' => 'present']));
        $this->assertSame(['C:VIOLATION'], $c(['clockIn' => null, 'clockOut' => null, 'requests' => 'none']));
        $this->assertSame(['A:OK', 'B:VIOLATION'], $c(['clockIn' => '09:01', 'clockOut' => null, 'requests' => 'none']));
        $this->assertSame(['A:VIOLATION', 'B:OK'], $c(['clockIn' => null, 'clockOut' => '18:02', 'requests' => 'none']));
        $this->assertSame(['A:OK', 'B:OK'], $c(['clockIn' => '09:01', 'clockOut' => '18:02', 'requests' => 'none']));
        // before start + grace: nothing yet; during the day only A; weekend / holiday: nothing
        $this->assertSame([['rule' => 'A', 'status' => 'PENDING', 'detail' => null]], Compliance::classifyDay($s, '2026-12-23', null, false, Clock::ub(2026, 12, 23, 9, 10), []));
        $this->assertSame('A:VIOLATION', implode(',', array_map(fn ($r) => $r['rule'] . ':' . $r['status'], Compliance::classifyDay($s, '2026-12-23', ['clockIn' => null, 'clockOut' => null, 'requests' => 'none'], false, Clock::ub(2026, 12, 23, 12, 0), []))));
        $this->assertSame([], Compliance::classifyDay($s, '2026-12-26', null, false, $now, []));
        $this->assertSame([], Compliance::classifyDay($s, '2026-12-23', null, false, $now, ['2026-12-23']));
        // Saturday schedule: Saturday is a workday only when the schedule lists it
        $sat = ['weekdays' => '1,2,3,4,5,6'] + $s;
        $satNow = Clock::ub(2026, 12, 26, 23, 0);
        $this->assertSame('C:VIOLATION', implode(',', array_map(fn ($r) => $r['rule'] . ':' . $r['status'], Compliance::classifyDay($sat, '2026-12-26', ['clockIn' => null, 'clockOut' => null, 'requests' => 'none'], false, $satNow, []))));
        $this->assertSame([], Compliance::classifyDay($s, '2026-12-26', ['clockIn' => null, 'clockOut' => null, 'requests' => 'none'], false, $satNow, []));
        // night shift: a missing check-out is never confirmed
        $night = ['startTime' => '22:00', 'endTime' => '06:00'] + $s;
        $rows = Compliance::classifyDay($night, '2026-12-22', ['clockIn' => '22:00', 'clockOut' => null, 'requests' => 'none'], false, Clock::ub(2026, 12, 23, 12, 0), []);
        $this->assertSame('UNVERIFIED', $rows[1]['status']);
    }

    public function testEvaluateStoresResultsAndHonoursSafetyRules(): void
    {
        $ok = $this->emp('Хэвийн', 900001);
        $unknown = $this->emp('Тодорхойгүй', 900002);
        $broken = $this->emp('Алдаатай', 900003);
        $noSchedule = $this->emp('Хуваарьгүй', 900004, false);
        $late = $this->emp('Гарсангүй', 900005);
        Mock::setDay(900001, '2026-12-21', ['clockIn' => '08:55', 'clockOut' => '18:05']);
        Mock::setDay(900001, '2026-12-22', []); // nothing recorded, no request → C
        Mock::setDay(900002, '2026-12-21', ['requests' => 'unknown']);
        Mock::setDay(900002, '2026-12-22', 'missing');
        Mock::setDay(900003, '2026-12-21', 'error');
        Mock::setDay(900005, '2026-12-21', ['clockIn' => '09:00']);
        Mock::setDay(900005, '2026-12-22', ['clockIn' => '09:00', 'clockOut' => '18:00', 'requests' => 'present']);

        $dry = Compliance::evaluate('2026-12-21', '2026-12-22', true);
        $this->assertTrue($dry['ok'], $dry['message'] ?? '');
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM attendance_compliance_results'), 'dry run stores nothing');
        $this->assertSame(1, $dry['unverifiedSchedules']);

        $r = Compliance::evaluate('2026-12-21', '2026-12-22', false);
        $this->assertSame(['2026-12-21 A:OK', '2026-12-21 B:OK', '2026-12-22 C:VIOLATION'], self::statuses($r['rows'], $ok));
        $this->assertSame(['2026-12-21 C:UNVERIFIED', '2026-12-22 C:DATA_UNAVAILABLE'], self::statuses($r['rows'], $unknown));
        $this->assertSame(['2026-12-21 C:DATA_UNAVAILABLE', '2026-12-22 C:DATA_UNAVAILABLE'], self::statuses($r['rows'], $broken));
        $this->assertSame([], self::statuses($r['rows'], $noSchedule));
        $this->assertSame(['2026-12-21 A:OK', '2026-12-21 B:VIOLATION', '2026-12-22 C:HAS_REQUEST'], self::statuses($r['rows'], $late));
        $this->assertSame(2, (int) Db::value("SELECT COUNT(*) FROM attendance_compliance_results WHERE status = 'VIOLATION'"));
        // idempotent: same range again does not duplicate rows
        $before = (int) Db::value('SELECT COUNT(*) FROM attendance_compliance_results');
        Compliance::evaluate('2026-12-21', '2026-12-22', false);
        $this->assertSame($before, (int) Db::value('SELECT COUNT(*) FROM attendance_compliance_results'));
        // future dates and long ranges are refused
        $this->assertFalse(Compliance::evaluate('2026-12-23', '2026-12-24', true)['ok']);
        $this->assertFalse(Compliance::evaluate('2026-11-01', '2026-12-22', true)['ok']);
        // nothing was ever queued: notifications are off by default
        $this->assertSame(0, Compliance::notify('2026-12-01', '2026-12-31'));
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM notifications'));
    }

    public function testWeekAndRepeatRulesAndNotificationGating(): void
    {
        $e = $this->emp('Долоо хоног', 900001);
        // 2026-12-14 (Mon) … 2026-12-20 (Sun): no attendance and no requests at all → 5 × C, then E and D
        $r = Compliance::evaluate('2026-12-14', '2026-12-20', false);
        $s = self::statuses($r['rows'], $e);
        $this->assertCount(5, array_filter($s, fn ($x) => str_ends_with($x, 'C:VIOLATION')));
        $this->assertContains('2026-12-14 E:VIOLATION', $s);
        $this->assertContains('2026-12-20 D:VIOLATION', $s);

        // notify needs notify=true AND dryRun=false
        Settings::set('compliance.notify', 'true');
        $this->assertSame(0, Compliance::notify('2026-12-14', '2026-12-20'));
        Settings::set('compliance.dryRun', 'false');
        $n = Compliance::notify('2026-12-14', '2026-12-20');
        $this->assertSame(7, $n); // 5 C + E + D
        $this->assertSame(0, Compliance::notify('2026-12-14', '2026-12-20'), 'never notified twice');
        $this->assertSame(0, (int) Db::value("SELECT COUNT(*) FROM attendance_compliance_results WHERE status = 'VIOLATION' AND notifiedAt IS NULL"));
        $body = (string) Db::value("SELECT body FROM notifications WHERE dedupeKey = 'CMP:C:$e:2026-12-15'");
        $this->assertStringContainsString('2026-12-15', $body);
    }

    public function testSchedulerStepIsOffByDefaultAndRunsOncePerDay(): void
    {
        $this->emp('Ажилтан', 900001);
        $r = Scheduler::run('CRON', false);
        $this->assertSame(['skipped' => 'Ирцийн хяналт идэвхгүй'], $r['steps']['attendanceCompliance']);
        Settings::set('compliance.enabled', 'true');
        $r = Scheduler::run('CRON', true); // dry run: evaluates, stores and sends nothing
        $this->assertTrue($r['steps']['attendanceCompliance']['ok']);
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM attendance_compliance_results'));
        $r = Scheduler::run('CRON', false);
        $this->assertSame('2026-12-22', $r['steps']['attendanceCompliance']['to']);
        $this->assertSame(0, $r['steps']['attendanceCompliance']['notified']);
        $this->assertSame('2026-12-23', Settings::get('compliance.lastRunDate'));
        $r = Scheduler::run('CRON', false);
        $this->assertSame(['skipped' => 'Өнөөдөр шалгасан'], $r['steps']['attendanceCompliance']);
    }

    public function testApiIsAdminOnlyAndRequiresVerification(): void
    {
        $emp = $this->emp('Ажилтан', 900001, false);
        $this->actAs($emp);
        $this->assertSame(403, $this->api('GET', '/api/management/compliance')->status);

        $this->actAs($this->admin);
        $page = $this->body($this->api('GET', '/api/management/compliance'))['data'];
        $this->assertFalse($page['migrationPending']);
        $this->assertSame('UNAVAILABLE', array_column($page['rules'], 'support', 'key')['F']);
        $this->assertFalse($page['settings']['enabled']);
        $this->assertTrue($page['settings']['dryRun']);
        $this->assertSame($emp, $page['unassigned'][0]['id']);

        $r = $this->api('POST', '/api/management/compliance/assign', ['employeeIds' => [$emp], 'scheduleId' => $this->schedule]);
        $this->assertSame(400, $r->status, 'verification checkbox is required');
        $r = $this->api('POST', '/api/management/compliance/assign', ['employeeIds' => [$emp], 'scheduleId' => $this->schedule, 'confirmVerified' => 'on']);
        $this->assertSame(200, $r->status, $r->body);
        $this->assertSame($this->admin, Db::value('SELECT verifiedById FROM attendance_schedule_assignments WHERE employeeId = ?', [$emp]));

        $r = $this->api('POST', '/api/management/compliance/settings', ['enabled' => 'on', 'notify' => 'on', 'runAfter' => '10:00', 'repeatThreshold' => '3']);
        $this->assertSame(400, $r->status, 'live notifications need the typed confirmation');
        $r = $this->api('POST', '/api/management/compliance/settings', ['enabled' => 'on', 'dryRun' => 'on', 'runAfter' => '10:00', 'repeatThreshold' => '3']);
        $this->assertSame(200, $r->status, $r->body);

        $r = $this->api('POST', '/api/management/compliance/preview', ['from' => '2026-12-21', 'to' => '2026-12-22']);
        $this->assertSame(200, $r->status, $r->body);
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM attendance_compliance_results'), 'preview stores nothing');
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM notifications'), 'preview sends nothing');
    }

    public function testMigrationGuardRefusesDestructiveSql(): void
    {
        foreach (['DROP TABLE employees;', 'TRUNCATE notifications;', 'DELETE FROM employees;', 'UPDATE employees SET isActive = 0;', 'ALTER TABLE employees DROP COLUMN phone;', 'CREATE TABLE x (id INT);'] as $sql) {
            try {
                Migrations::assertSafe('x.sql', $sql);
                $this->fail("accepted: $sql");
            } catch (\RuntimeException) {
                $this->addToAssertionCount(1);
            }
        }
        foreach (glob(Migrations::dir() . '/*.sql') ?: [] as $f) {
            Migrations::assertSafe($f, (string) file_get_contents($f)); // shipped files pass the guard
        }
        $this->assertSame([], Migrations::pending());
    }
}
