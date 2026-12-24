<?php

declare(strict_types=1);

namespace Tests\Unit;

use App\Auth\PasswordAdmin;
use App\Automation\Attendance;
use App\Notifications\Schedules;
use App\Push\WebPush;
use App\Support\Clock;
use PHPUnit\Framework\TestCase;

/** Pure logic ports: schedule-time.ts, attendance decide/dueStage, push endpoint guard, resetPermission. */
final class ServicesTest extends TestCase
{
    private static function ub(string $local): \DateTimeImmutable
    {
        return (new \DateTimeImmutable($local, new \DateTimeZone('Asia/Ulaanbaatar')))->setTimezone(new \DateTimeZone('UTC'));
    }

    public function testOnceOccursOnlyInTheFuture(): void
    {
        $s = ['repeat' => 'ONCE', 'startDate' => '2026-03-10', 'timeOfDay' => '09:00', 'weekdays' => null];
        $this->assertEquals(self::ub('2026-03-10 09:00'), Schedules::nextOccurrence($s, self::ub('2026-03-10 08:00')));
        $this->assertNull(Schedules::nextOccurrence($s, self::ub('2026-03-10 09:00')));
    }

    public function testWeeklyWithExtraTimesAndEndDate(): void
    {
        // 2026-03-09 is a Monday.
        $s = ['repeat' => 'WEEKLY', 'startDate' => '2026-03-09', 'timeOfDay' => '09:00', 'extraTimes' => '17:30', 'weekdays' => '1,3', 'endDate' => '2026-03-11'];
        $this->assertEquals(self::ub('2026-03-09 17:30'), Schedules::nextOccurrence($s, self::ub('2026-03-09 10:00')));
        $this->assertEquals(self::ub('2026-03-11 09:00'), Schedules::nextOccurrence($s, self::ub('2026-03-09 18:00')));
        $this->assertNull(Schedules::nextOccurrence($s, self::ub('2026-03-11 18:00')), 'after endDate');
    }

    public function testMonthlyLastDayAndMissingDays(): void
    {
        $s = ['repeat' => 'MONTHLY', 'startDate' => '2026-04-01', 'timeOfDay' => '08:00', 'monthDays' => '31,L', 'weekdays' => null];
        // April has no 31st: only "L" (30th) fires.
        $this->assertEquals(self::ub('2026-04-30 08:00'), Schedules::nextOccurrence($s, self::ub('2026-04-01 00:00')));
        $this->assertEquals(self::ub('2026-05-31 08:00'), Schedules::nextOccurrence($s, self::ub('2026-04-30 08:00')));
    }

    public function testIntervalAnchorsAtStart(): void
    {
        $s = ['repeat' => 'INTERVAL', 'startDate' => '2026-03-10', 'timeOfDay' => '09:00', 'intervalMinutes' => 90, 'weekdays' => null];
        $this->assertEquals(self::ub('2026-03-10 09:00'), Schedules::nextOccurrence($s, self::ub('2026-03-09 12:00')));
        $this->assertEquals(self::ub('2026-03-10 12:00'), Schedules::nextOccurrence($s, self::ub('2026-03-10 10:31')));
        $this->assertCount(3, Schedules::previewOccurrences($s, self::ub('2026-03-10 08:00'), 3));
    }

    public function testAttendanceDecisionNeverTreatsMissingDataAsViolation(): void
    {
        $this->assertSame('NO_DATA', Attendance::decide('ATTENDANCE_CHECK_IN', null));
        $this->assertSame('REQUESTS_UNREADABLE', Attendance::decide('ATTENDANCE_CHECK_IN', ['requests' => 'unknown', 'clockIn' => null, 'clockOut' => null]));
        $this->assertSame('HAS_REQUEST', Attendance::decide('ATTENDANCE_CHECK_IN', ['requests' => 'present', 'clockIn' => null, 'clockOut' => null]));
        $this->assertNull(Attendance::decide('ATTENDANCE_CHECK_IN', ['requests' => 'none', 'clockIn' => null, 'clockOut' => null]));
        $this->assertSame('RECORDED', Attendance::decide('ATTENDANCE_CHECK_IN', ['requests' => 'none', 'clockIn' => '09:01', 'clockOut' => null]));
        $this->assertSame('NO_CHECK_IN', Attendance::decide('ATTENDANCE_CHECK_OUT', ['requests' => 'none', 'clockIn' => null, 'clockOut' => null]));
        $this->assertNull(Attendance::decide('ATTENDANCE_CHECK_OUT', ['requests' => 'none', 'clockIn' => '09:01', 'clockOut' => null]));
    }

    public function testDueStageWindows(): void
    {
        $rule = ['firstTime' => '09:30', 'secondTime' => '10:00'];
        $this->assertNull(Attendance::dueStage($rule, self::ub('2026-03-10 09:29'), 60));
        $this->assertSame(1, Attendance::dueStage($rule, self::ub('2026-03-10 09:45'), 60)['stage']);
        $this->assertSame(2, Attendance::dueStage($rule, self::ub('2026-03-10 10:10'), 60)['stage']);
        $this->assertNull(Attendance::dueStage($rule, self::ub('2026-03-10 11:00'), 60), 'late cron never sends an obsolete reminder');
        $this->assertSame([5, 1, 2], Attendance::parseWeekdays('5,1,x,9,2'), 'insertion order, like the original Set');
    }

    public function testPushEndpointGuard(): void
    {
        $this->assertTrue(WebPush::isAllowedEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
        $this->assertTrue(WebPush::isAllowedEndpoint('https://web.push.apple.com/QW'));
        $this->assertFalse(WebPush::isAllowedEndpoint('http://fcm.googleapis.com/x'));
        $this->assertFalse(WebPush::isAllowedEndpoint('https://evil.example/fcm.googleapis.com'));
        $this->assertFalse(WebPush::isAllowedEndpoint('https://user:pw@fcm.googleapis.com/x'));
        $this->assertFalse(WebPush::isAllowedEndpoint('https://fcm.googleapis.com:8443/x'));
        $this->assertFalse(WebPush::isAllowedEndpoint('https://169.254.169.254/latest'));
        $bad = WebPush::validateSubscription(['endpoint' => 'https://fcm.googleapis.com/x', 'keys' => ['p256dh' => 'short', 'auth' => 'x']]);
        $this->assertFalse($bad['ok']);
        $good = WebPush::validateSubscription(['endpoint' => 'https://fcm.googleapis.com/x', 'keys' => ['p256dh' => str_repeat('A', 87), 'auth' => str_repeat('b', 22)]]);
        $this->assertTrue($good['ok']);
        $p = json_decode(WebPush::payload(['id' => 'i', 'title' => str_repeat('т', 100), 'body' => str_repeat('б', 200), 'url' => '/n/i', 'tag' => 'i']), true);
        $this->assertSame(80, mb_strlen($p['title']));
        $this->assertSame(158, mb_strlen($p['body']));
        $this->assertSame(['v', 'id', 'title', 'body', 'url', 'tag'], array_keys($p), 'no click_action / deep-link extras');
    }

    public function testResetPermission(): void
    {
        $this->assertSame('not-admin', PasswordAdmin::permission(['MANAGER'], false, 'a', 'b', []));
        $this->assertSame('self', PasswordAdmin::permission(['SYSTEM_ADMIN'], true, 'a', 'a', ['SYSTEM_ADMIN']));
        $this->assertSame('admin-target', PasswordAdmin::permission(['SYSTEM_ADMIN'], false, 'a', 'b', ['SYSTEM_ADMIN']));
        $this->assertSame('ok', PasswordAdmin::permission(['SYSTEM_ADMIN'], true, 'a', 'b', ['SYSTEM_ADMIN']));
        $this->assertSame('ok', PasswordAdmin::permission(['SYSTEM_ADMIN'], false, 'a', 'b', ['EMPLOYEE']));
    }
}
