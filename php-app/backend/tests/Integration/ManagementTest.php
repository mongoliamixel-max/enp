<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Auth\Passwords;
use App\Integrations\Timely\Client;
use App\Notifications\Dispatcher;
use App\Push\WebPush;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;
use App\Support\Settings;
use Tests\DbTestCase;

/** Management API, admin password reset, Notification Center, dispatch and jobs (ports of admin/password/outbox/push/scheduler tests). */
final class ManagementTest extends DbTestCase
{
    private string $dept;
    private string $admin;
    private string $emp;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dept = $this->mkDept('Борлуулалт');
        $this->admin = $this->mkEmp('Админ', ['SYSTEM_ADMIN'], ['departmentId' => $this->dept, 'loginName' => 'admin', 'passwordHash' => Passwords::hash('Admin-pass-1', 4), 'timelyEmployeeId' => '900001']);
        $this->emp = $this->mkEmp('Ажилтан', [], ['departmentId' => $this->dept, 'loginName' => 'emp', 'timelyEmployeeId' => '900002', 'phone' => '99112233']);
        WebPush::$sender = null;
        Client::$transport = null;
        foreach (['TIMELY_API_KEY', 'TIMELY_NOTIFICATIONS_ENABLED', 'TIMELY_MOCK', 'WEB_PUSH_ENABLED', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as $k) {
            Env::set($k, null);
        }
    }

    protected function tearDown(): void
    {
        WebPush::$sender = null;
        Client::$transport = null;
        foreach (['TIMELY_API_KEY', 'TIMELY_NOTIFICATIONS_ENABLED', 'TIMELY_MOCK', 'WEB_PUSH_ENABLED', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as $k) {
            Env::set($k, null);
        }
        parent::tearDown();
    }

    public function testManagementIsAdminOnlyAndNeverLeaksSecrets(): void
    {
        $this->actAs($this->emp);
        $this->assertSame(403, $this->api('GET', '/api/management/employees')->status);
        $this->assertSame(403, $this->api('POST', '/api/management/settings', ['windowMinutes' => '30'])->status);
        $this->assertSame(1, (int) Db::value("SELECT COUNT(*) FROM audit_logs WHERE action = 'ACCESS_DENIED'") >= 1 ? 1 : 0);

        $this->actAs($this->admin);
        $r = $this->api('GET', '/api/management/employees?q=Ажил');
        $this->assertSame(200, $r->status, $r->body);
        $d = $this->body($r)['data'];
        $this->assertSame(1, $d['total']);
        $this->assertStringNotContainsString('passwordHash', $r->body);
        $this->assertStringNotContainsString('$2', $r->body);
        $this->assertNull($d['rows'][0]['reset']);
        foreach (['/api/management/dashboard', '/api/management/settings', '/api/management/timely', "/api/management/employees/{$this->emp}", '/api/management/permissions', '/api/management/audit-logs', '/api/management/tasks', '/api/management/notifications', '/api/management/notifications/history', '/api/management/notifications/devices', '/api/management/notifications/rules', '/api/management/notifications/new-form'] as $path) {
            $res = $this->api('GET', $path);
            $this->assertSame(200, $res->status, "$path: {$res->body}");
            $this->assertStringNotContainsString('apiKey', $res->body, $path);
            $this->assertStringNotContainsString('privateKey', $res->body, $path);
            $this->assertStringNotContainsString('checkedKeyHash', $res->body, $path);
        }
    }

    public function testCreateEmployeeAndDepartmentAndRoles(): void
    {
        $this->actAs($this->admin);
        $r = $this->api('POST', '/api/management/employees', ['lastName' => 'Бат', 'firstName' => 'Дорж', 'departmentId' => $this->dept, 'phone' => '+976 8811-2233']);
        $this->assertSame(200, $r->status, $r->body);
        $this->assertMatchesRegularExpression('#^/management/employees/[0-9a-f-]{36}\?ok=employee_created$#', $this->body($r)['data']['redirect']);
        $e = Db::one("SELECT * FROM employees WHERE firstName = 'Дорж'");
        $this->assertSame('Бат Дорж', $e['fullName']);
        $this->assertSame('88112233', $e['phone']);
        $this->assertSame('MANUAL', $e['dataSource']);
        $this->assertStringStartsWith('M', $e['employeeCode']);

        $this->assertSame(200, $this->api('POST', '/api/management/departments', ['name' => 'Санхүү'])->status);
        $dup = $this->api('POST', '/api/management/departments', ['name' => 'Санхүү']);
        $this->assertSame('Ийм нэртэй хэлтэс байна.', $this->body($dup)['error']['message']);

        $r = $this->api('POST', "/api/management/employees/{$e['id']}/roles", ['roles' => 'MANAGER']);
        $this->assertSame(200, $r->status, $r->body);
        $this->assertSame(1, (int) Db::value('SELECT COUNT(*) FROM manager_scopes WHERE employeeId = ?', [$e['id']]), 'new manager gets own department');
        $self = $this->api('POST', "/api/management/employees/{$this->admin}/roles", ['roles' => []]);
        $this->assertSame('Өөрийнхөө системийн админ эрхийг хасах боломжгүй.', $this->body($self)['error']['message']);
    }

    public function testAdminPasswordResetRequiresStepUpAndRevokesEverything(): void
    {
        $this->actAs($this->emp);
        $empSession = $this->jar['mixel_session'];
        $this->actAs($this->admin);
        $bad = $this->api('POST', "/api/management/employees/{$this->emp}/reset-password", ['password' => 'New-pass-123', 'confirm' => 'New-pass-123', 'actorPassword' => 'wrong']);
        $this->assertSame('Таны (админы) өөрийн нууц үг буруу байна.', $this->body($bad)['error']['message']);
        $ok = $this->api('POST', "/api/management/employees/{$this->emp}/reset-password", ['password' => 'New-pass-123', 'confirm' => 'New-pass-123', 'mustChange' => 'on', 'actorPassword' => 'Admin-pass-1']);
        $this->assertSame(200, $ok->status, $ok->body);
        $this->assertStringContainsString('1 төхөөрөмжөөс гаргалаа', $this->body($ok)['message']);
        $e = Db::one('SELECT passwordHash, mustChangePassword FROM employees WHERE id = ?', [$this->emp]);
        $this->assertTrue(Passwords::verify('New-pass-123', $e['passwordHash']));
        $this->assertSame(1, (int) $e['mustChangePassword']);
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM sessions WHERE employeeId = ?', [$this->emp]));
        // Audits never contain any password.
        foreach (Db::all("SELECT details FROM audit_logs WHERE action = 'ADMIN_PASSWORD_RESET'") as $a) {
            $this->assertStringNotContainsString('New-pass', (string) $a['details']);
            $this->assertStringNotContainsString('Admin-pass', (string) $a['details']);
        }
        $this->assertNotSame('', $empSession);

        // Another admin can only be reset with the special right; the last holder cannot lose it.
        $admin2 = $this->mkEmp('Админ 2', ['SYSTEM_ADMIN'], ['loginName' => 'admin2']);
        $denied = $this->api('POST', "/api/management/employees/$admin2/reset-password", ['password' => 'New-pass-123', 'confirm' => 'New-pass-123', 'actorPassword' => 'Admin-pass-1']);
        $this->assertSame(403, $denied->status);
        Db::update('employees', ['canResetAdminPasswords' => 1], ['id' => $this->admin]);
        $last = $this->api('POST', "/api/management/employees/{$this->admin}/admin-reset-right", ['value' => false]);
        $this->assertSame('Сүүлийн эрх эзэмшигчээс эрхийг хасах боломжгүй.', $this->body($last)['error']['message']);
    }

    public function testDeactivateCancelsPendingNotificationsAndBlocksSelf(): void
    {
        $this->actAs($this->admin);
        $self = $this->api('POST', "/api/management/employees/{$this->admin}/deactivate", ['reason' => 'x']);
        $this->assertSame('Өөрийнхөө хандалтыг хаах боломжгүй.', $this->body($self)['error']['message']);
        $r = $this->api('POST', '/api/management/notifications/send', ['title' => 'Мэдэгдэл', 'body' => 'Текст', 'recipients' => $this->emp, 'channel' => 'TIMELY']);
        $this->assertSame(200, $r->status, $r->body);
        $this->assertSame('/management/notifications/history?ok=notification_sent', $this->body($r)['data']['redirect']);
        $this->assertSame(200, $this->api('POST', "/api/management/employees/{$this->emp}/deactivate", ['reason' => 'Гарсан', 'status' => 'TERMINATED'])->status);
        $this->assertSame('CANCELLED', Db::value('SELECT status FROM notifications WHERE employeeId = ?', [$this->emp]));
    }

    public function testMockTimelyDispatchIsSimulatedAndNothingIsSent(): void
    {
        $called = 0;
        Client::$transport = function () use (&$called) {
            $called++;
            return ['status' => 500, 'body' => '{}', 'headers' => []];
        };
        $this->actAs($this->admin);
        $this->api('POST', '/api/management/notifications/send', ['title' => 'Сайн байна уу', 'body' => 'Текст', 'recipients' => [$this->emp], 'channel' => 'TIMELY']);
        $rep = Dispatcher::run();
        $this->assertSame(1, $rep['simulated']);
        $this->assertSame(0, $called, 'mock mode never calls the real API');
        $this->assertSame('SIMULATED', Db::value('SELECT status FROM notifications WHERE employeeId = ?', [$this->emp]));
    }

    public function testLiveTimelyDispatchSendsDocumentedBodyOnceAndHandlesRateLimit(): void
    {
        Env::set('TIMELY_API_KEY', 'timely_sk_' . str_repeat('x', 32));
        Env::set('TIMELY_NOTIFICATIONS_ENABLED', 'true');
        Settings::set('timely.notificationsActivated', 'true');
        Settings::set('timely.notifyTestMode', 'false');
        $sent = [];
        Client::$transport = function ($method, $url, $headers, $body) use (&$sent) {
            $sent[] = ['url' => $url, 'headers' => $headers, 'body' => json_decode((string) $body, true)];
            return ['status' => 200, 'body' => json_encode(['success' => true, 'result' => ['notificationId' => 77, 'recipientCount' => 1, 'unmatched' => ['workerIds' => []], 'quota' => ['sends' => ['limit' => 100, 'remaining' => 99], 'broadcasts' => ['limit' => 5, 'remaining' => 5], 'resetsAt' => '2099-01-01T00:00:00Z']]]), 'headers' => []];
        };
        $this->actAs($this->admin);
        $this->api('POST', '/api/management/notifications/send', ['title' => 'Гарчиг', 'body' => 'Текст', 'recipients' => [$this->emp], 'channel' => 'TIMELY']);
        $rep = Dispatcher::run();
        $this->assertSame(1, $rep['sent'], json_encode($rep));
        $this->assertCount(1, $sent);
        $this->assertStringEndsWith('/notifications', $sent[0]['url']);
        $this->assertSame(['title', 'body', 'to'], array_keys($sent[0]['body']), 'only documented fields');
        $this->assertSame([900002], $sent[0]['body']['to']['workerIds']);
        $this->assertMatchesRegularExpression('/^mixel-[0-9a-f-]{36}$/', $sent[0]['headers']['Idempotency-Key']);
        $n = Db::one('SELECT status, providerId FROM notifications WHERE employeeId = ?', [$this->emp]);
        $this->assertSame(['SENT', '77'], [$n['status'], $n['providerId']]);
        $this->assertSame(0, Dispatcher::run()['sent'], 'never sent twice');

        // 429 → requeued with the same key and the queue pauses.
        Client::$transport = fn () => ['status' => 429, 'body' => json_encode(['success' => false, 'message' => 'limit']), 'headers' => ['retry-after' => '120']];
        $this->api('POST', '/api/management/notifications/send', ['title' => 'Дахин', 'body' => 'Текст 2', 'recipients' => [$this->emp], 'channel' => 'TIMELY']);
        $rep = Dispatcher::run();
        $this->assertSame('RATE', $rep['paused']);
        $this->assertSame('QUEUED', Db::value("SELECT status FROM notifications WHERE title = 'Дахин'"));
        $this->assertNotSame('', Settings::get('timely.notifyPausedUntil'));
    }

    public function testWebPushDeliveryUsesOnlyOwnActiveDevices(): void
    {
        Env::set('WEB_PUSH_ENABLED', 'true');
        Env::set('VAPID_PUBLIC_KEY', 'BPub' . str_repeat('a', 83));
        Env::set('VAPID_PRIVATE_KEY', str_repeat('p', 43));
        Env::set('VAPID_SUBJECT', 'mailto:it@example.mn');
        $this->actAs($this->emp);
        $sub = ['endpoint' => 'https://fcm.googleapis.com/fcm/send/device1', 'keys' => ['p256dh' => str_repeat('A', 87), 'auth' => str_repeat('b', 22)]];
        $this->assertSame(200, $this->api('POST', '/api/push/subscribe', ['subscription' => $sub])->status);
        $evil = $this->api('POST', '/api/push/subscribe', ['subscription' => ['endpoint' => 'https://evil.example/x'] + $sub]);
        $this->assertSame('Төхөөрөмжийн мэдэгдлийн хаяг зөвшөөрөгдөөгүй байна.', $this->body($evil)['error']['message']);
        $payloads = [];
        WebPush::$sender = function ($target, $payload) use (&$payloads) {
            $payloads[] = [$target['endpoint'], json_decode($payload, true)];
            return ['ok' => true, 'statusCode' => 201];
        };
        $this->assertSame(200, $this->api('POST', '/api/push/test')->status);
        $rep = Dispatcher::run();
        $this->assertSame(1, $rep['push']['sent']);
        $this->assertSame('https://fcm.googleapis.com/fcm/send/device1', $payloads[0][0]);
        $this->assertStringStartsWith('/n/', $payloads[0][1]['url']);
        // A 410 answer revokes the device.
        WebPush::$sender = fn () => ['ok' => false, 'statusCode' => 410];
        $this->api('POST', '/api/push/test');
        Dispatcher::run();
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM push_subscriptions WHERE isActive = 1'));
    }

    public function testScheduleLifecycleAndCronSendsOnce(): void
    {
        $this->actAs($this->admin);
        $tomorrow = Clock::addDays(Clock::ubDay(Clock::now()), 1);
        $r = $this->api('POST', '/api/management/notifications/send', ['title' => 'Товлосон', 'body' => 'Текст', 'recipients' => [$this->emp], 'scheduled' => 'on', 'repeat' => 'ONCE', 'date' => $tomorrow, 'time' => '09:00', 'channel' => 'TIMELY']);
        $this->assertSame(200, $r->status, $r->body);
        $s = Db::one('SELECT * FROM scheduled_notifications');
        $this->assertSame('ACTIVE', $s['status']);
        $this->assertSame(200, $this->api('POST', "/api/management/notifications/schedules/{$s['id']}/status", ['action' => 'PAUSE'])->status);
        $this->assertSame(200, $this->api('POST', "/api/management/notifications/schedules/{$s['id']}/status", ['action' => 'RESUME'])->status);
        Clock::freeze(Clock::at($tomorrow, '09:01'));
        $out = \App\Notifications\Schedules::processDue();
        $this->assertSame(1, $out['sent']);
        $this->assertSame(0, \App\Notifications\Schedules::processDue()['sent'], 'an occurrence is sent at most once');
        $this->assertSame('COMPLETED', Db::value('SELECT status FROM scheduled_notifications WHERE id = ?', [$s['id']]));
        $this->assertSame(1, (int) Db::value('SELECT COUNT(*) FROM notifications WHERE scheduleId = ?', [$s['id']]));
    }

    public function testJobsDryRunWritesOnlyTheRunRecordAndLockPreventsOverlap(): void
    {
        $this->actAs($this->admin);
        $this->api('POST', '/api/management/notifications/send', ['title' => 'Х', 'body' => 'Т', 'recipients' => [$this->emp], 'channel' => 'TIMELY']);
        $r = $this->api('POST', '/api/management/jobs/run', ['mode' => 'dry']);
        $this->assertSame(200, $r->status, $r->body);
        $this->assertStringStartsWith('Шалгалт (юу ч илгээгээгүй)', $this->body($r)['message']);
        $this->assertSame('QUEUED', Db::value('SELECT status FROM notifications'));
        $this->assertSame(1, (int) Db::value('SELECT dryRun FROM job_runs'));
        $lock = \App\Support\Locks::acquire('scheduler', 60_000);
        $locked = $this->api('POST', '/api/management/jobs/run', ['mode' => 'run']);
        $this->assertSame('Өөр ажил яг одоо явагдаж байна. Түр хүлээгээд дахин оролдоно уу.', $this->body($locked)['error']['message']);
        \App\Support\Locks::release($lock);
    }

    public function testSettingsAndSyncPreviewAndMockSync(): void
    {
        $this->actAs($this->admin);
        $bad = $this->api('POST', '/api/management/settings', ['nonWorkingDates' => '2026-13-1']);
        $this->assertStringStartsWith('Огноо буруу', $this->body($bad)['error']['message']);
        $this->assertSame(200, $this->api('POST', '/api/management/settings', ['nonWorkingDates' => "2027-01-01\n2026-12-29", 'windowMinutes' => '999', 'requireTimely' => 'on'])->status);
        $this->assertSame('["2026-12-29","2027-01-01"]', Settings::get('attendance.nonWorkingDates'));
        $this->assertSame('240', Settings::get('attendance.windowMinutes'));
        $prev = $this->api('POST', '/api/management/timely/sync-preview');
        $this->assertSame(200, $prev->status, $prev->body);
        $this->assertSame('MOCK', $this->body($prev)['data']['preview']['source']);
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM sync_runs'), 'preview writes nothing');
    }
}
