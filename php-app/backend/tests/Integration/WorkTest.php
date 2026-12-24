<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Auth\Activation;
use App\Support\Db;
use App\Support\Settings;
use Tests\DbTestCase;

/** Tasks, requests, outbox and inbox through the API (ports of tests/tasks*.test.ts, requests*.test.ts, inbox tests). */
final class WorkTest extends DbTestCase
{
    private string $dept;
    private string $mgr;
    private string $emp;
    private string $outsider;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dept = $this->mkDept('Борлуулалт');
        $other = $this->mkDept('Санхүү');
        $this->mgr = $this->mkEmp('Менежер', ['MANAGER'], ['departmentId' => $this->dept, 'timelyEmployeeId' => '101']);
        $this->emp = $this->mkEmp('Ажилтан', [], ['departmentId' => $this->dept, 'timelyEmployeeId' => '102']);
        $this->outsider = $this->mkEmp('Гадны', [], ['departmentId' => $other, 'timelyEmployeeId' => '103']);
        Db::insert('manager_scopes', ['employeeId' => $this->mgr, 'departmentId' => $this->dept, 'createdAt' => '2026-01-01 00:00:00.000'], false);
    }

    private function createTask(array $assignees, string $deadline = ''): string
    {
        $this->actAs($this->mgr);
        $r = $this->api('POST', '/api/tasks', ['title' => 'Сарын тайлан', 'description' => 'Тайлбар', 'deadline' => $deadline, 'assignees' => count($assignees) === 1 ? $assignees[0] : $assignees]);
        $this->assertSame(200, $r->status, $r->body);
        $redirect = $this->body($r)['data']['redirect'];
        $this->assertMatchesRegularExpression('#^/tasks/[0-9a-f-]{36}\?ok=task_created$#', $redirect);
        return substr($redirect, 7, 36);
    }

    public function testManagerCreatesTaskAndNotificationIsQueuedTransactionally(): void
    {
        $taskId = $this->createTask([$this->emp]);
        $a = Db::one('SELECT * FROM task_assignees WHERE taskId = ?', [$taskId]);
        $this->assertSame($this->emp, $a['employeeId']);
        $this->assertSame('NEW', $a['status']);
        $n = Db::all('SELECT * FROM notifications WHERE employeeId = ?', [$this->emp]);
        $this->assertCount(1, $n);
        $this->assertSame('TIMELY', $n[0]['channel']);
        $this->assertSame("TASK_ASSIGNED:{$a['id']}", $n[0]['dedupeKey']);
        $this->assertSame('TASK_ASSIGNED', $n[0]['templateKey']);
        $inbox = Db::one('SELECT * FROM inbox_notifications WHERE employeeId = ?', [$this->emp]);
        $this->assertSame("/tasks/$taskId", $inbox['link']);
        $this->assertSame($inbox['id'], $n[0]['inboxId']);
        // Lock-screen text never contains the task title.
        $this->assertStringNotContainsString('Сарын тайлан', $n[0]['body']);
        $this->assertSame(1, (int) Db::value("SELECT COUNT(*) FROM audit_logs WHERE action = 'TASK_CREATED'"));
    }

    public function testOutOfScopeAndNonManagerAreRejected(): void
    {
        $this->actAs($this->mgr);
        $r = $this->api('POST', '/api/tasks', ['title' => 'Ажил', 'assignees' => [$this->outsider]]);
        $this->assertSame(400, $r->status);
        $this->assertStringContainsString('боломжгүй', $this->body($r)['error']['message']);
        $this->actAs($this->emp);
        $r = $this->api('POST', '/api/tasks', ['title' => 'Ажил', 'assignees' => [$this->emp]]);
        $this->assertSame('Даалгавар өгөх эрх танд алга.', $this->body($r)['error']['message']);
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM tasks'));
        $this->assertSame(404, $this->api('GET', '/api/tasks/new-form')->status);
    }

    public function testPastDeadlineAndRuleChannelBoth(): void
    {
        $this->actAs($this->mgr);
        $r = $this->api('POST', '/api/tasks', ['title' => 'Ажил', 'deadline' => '2020-01-01T10:00', 'assignees' => [$this->emp]]);
        $this->assertSame('Дуусах хугацаа өнгөрсөн цаг байж болохгүй.', $this->body($r)['error']['message']);
        Settings::set('notify.eventRules', json_encode(['TASK_ASSIGNED' => ['enabled' => true, 'channel' => 'BOTH']]));
        $this->createTask([$this->emp]);
        $rows = Db::all('SELECT channel, dedupeKey FROM notifications ORDER BY channel');
        $this->assertSame(['TIMELY', 'WEB_PUSH'], array_column($rows, 'channel'));
        $this->assertStringEndsWith('#push', $rows[1]['dedupeKey']);
        $this->assertSame(1, (int) Db::value('SELECT COUNT(*) FROM inbox_notifications'));
    }

    public function testDisabledRuleSendsNothing(): void
    {
        Settings::set('notify.eventRules', json_encode(['TASK_ASSIGNED' => ['enabled' => false]]));
        $this->createTask([$this->emp]);
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM notifications'));
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM inbox_notifications'));
    }

    public function testEmployeeStatusFlowReviewAndIdor(): void
    {
        $taskId = $this->createTask([$this->emp]);
        $aid = Db::value('SELECT id FROM task_assignees WHERE taskId = ?', [$taskId]);
        $this->actAs($this->outsider);
        $this->assertSame(404, $this->api('GET', "/api/tasks/$taskId")->status);
        $r = $this->api('POST', "/api/assignments/$aid/status", ['to' => 'ACCEPTED']);
        $this->assertSame('Даалгавар олдсонгүй.', $this->body($r)['error']['message']);

        $this->actAs($this->emp);
        $this->assertSame('Энэ төлөв рүү шилжүүлэх боломжгүй.', $this->body($this->api('POST', "/api/assignments/$aid/status", ['to' => 'DONE']))['error']['message']);
        $this->assertSame('Төлөв: Хүлээн авсан', $this->body($this->api('POST', "/api/assignments/$aid/status", ['to' => 'ACCEPTED']))['message']);
        $this->api('POST', "/api/assignments/$aid/status", ['to' => 'IN_PROGRESS']);
        $this->api('POST', "/api/assignments/$aid/status", ['to' => 'DONE', 'note' => 'Дууслаа']);
        $row = Db::one('SELECT * FROM task_assignees WHERE id = ?', [$aid]);
        $this->assertSame('DONE', $row['status']);
        $this->assertSame('Дууслаа', $row['completionNote']);
        $this->assertNotNull($row['acceptedAt']);
        $this->assertSame(1, (int) Db::value("SELECT COUNT(*) FROM notifications WHERE eventType = 'TASK_REVIEW' AND employeeId = ?", [$this->mgr]));
        // The employee sees only their own row
        $view = $this->body($this->api('GET', "/api/tasks/$taskId"))['data'];
        $this->assertFalse($view['canManage']);
        $this->assertSame([], $view['task']['assignees']);

        $this->actAs($this->mgr);
        $this->api('POST', "/api/assignments/$aid/review", ['decision' => 'RETURN', 'note' => 'Засна уу']);
        $this->assertSame('IN_PROGRESS', Db::value('SELECT status FROM task_assignees WHERE id = ?', [$aid]));
        $this->assertSame(1, (int) Db::value("SELECT COUNT(*) FROM notifications WHERE eventType = 'TASK_RETURNED'"));
        $again = $this->api('POST', "/api/assignments/$aid/review", ['decision' => 'APPROVE']);
        $this->assertSame('Энэ ажлыг аль хэдийн хянасан байна.', $this->body($again)['error']['message']);
    }

    public function testUpdateAndCancel(): void
    {
        $taskId = $this->createTask([$this->emp]);
        $r = $this->api('POST', "/api/tasks/$taskId", ['title' => 'Шинэ нэр', 'assignees' => [$this->emp, $this->mgr]]);
        $this->assertSame("/tasks/$taskId?ok=task_updated", $this->body($r)['data']['redirect']);
        $this->assertSame(1, (int) Db::value("SELECT COUNT(*) FROM notifications WHERE eventType = 'TASK_UPDATED'"));
        // the manager assigned to themselves: no self-notification
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM notifications WHERE employeeId = ?', [$this->mgr]));
        $this->assertSame('Даалгаврыг цуцаллаа.', $this->body($this->api('POST', "/api/tasks/$taskId/cancel", ['reason' => 'Хэрэггүй']))['message']);
        $this->assertSame('CANCELLED', Db::value('SELECT status FROM tasks WHERE id = ?', [$taskId]));
        $this->assertSame(0, (int) Db::value("SELECT COUNT(*) FROM task_assignees WHERE taskId = ? AND status <> 'CANCELLED'", [$taskId]));
        $this->assertSame('Энэ даалгавар аль хэдийн цуцлагдсан байна.', $this->body($this->api('POST', "/api/tasks/$taskId/cancel", []))['error']['message']);
    }

    public function testRequestExtendDeadlineApproveOnce(): void
    {
        $d1 = (new \DateTimeImmutable('+20 days'))->format('Y-m-d');
        $d2 = (new \DateTimeImmutable('+24 days'))->format('Y-m-d');
        $taskId = $this->createTask([$this->emp], "{$d1}T10:00");
        $aid = Db::value('SELECT id FROM task_assignees WHERE taskId = ?', [$taskId]);
        $this->actAs($this->emp);
        $r = $this->api('POST', '/api/requests', ['type' => 'EXTEND_DEADLINE', 'assigneeId' => $aid, 'body' => 'Хугацаа хэрэгтэй', 'requestedDueAt' => "{$d2}T10:00"]);
        $this->assertSame('/requests?tab=mine&ok=request_created', $this->body($r)['data']['redirect'], $r->body);
        $req = Db::one('SELECT * FROM requests');
        $this->assertSame($this->mgr, $req['recipientId']);
        $dup = $this->api('POST', '/api/requests', ['type' => 'EXTEND_DEADLINE', 'assigneeId' => $aid, 'body' => 'Дахиад', 'requestedDueAt' => "{$d2}T11:00"]);
        $this->assertSame('Энэ ажлын талаар ижил хүсэлт хүлээгдэж байна.', $this->body($dup)['error']['message']);

        $this->actAs($this->mgr);
        $list = $this->body($this->api('GET', '/api/requests'))['data'];
        $this->assertSame('inbox', $list['tab']);
        $this->assertCount(1, $list['list']);
        $this->assertSame('Хүсэлтийг зөвшөөрлөө.', $this->body($this->api('POST', "/api/requests/{$req['id']}/decide", ['decision' => 'APPROVE']))['message']);
        $this->assertSame("{$d2} 02:00:00.000", Db::value('SELECT dueAt FROM task_assignees WHERE id = ?', [$aid]));
        $this->assertSame('Энэ хүсэлтийг аль хэдийн шийдвэрлэсэн байна.', $this->body($this->api('POST', "/api/requests/{$req['id']}/decide", ['decision' => 'REJECT']))['error']['message']);
        $this->assertSame(1, (int) Db::value("SELECT COUNT(*) FROM notifications WHERE dedupeKey = ?", ["REQUEST_DECIDED:{$req['id']}"]));
    }

    public function testInboxDeepLinkMarksReadAndNeverLeaksOthers(): void
    {
        $taskId = $this->createTask([$this->emp]);
        $inbox = Db::value('SELECT id FROM inbox_notifications WHERE employeeId = ?', [$this->emp]);
        $this->jar = [];
        $r = $this->api('GET', "/n/$inbox");
        $this->assertSame(303, $r->status);
        $this->assertSame("/login?next=%2Fn%2F$inbox", $r->headers['Location']);
        $this->actAs($this->outsider);
        $this->assertSame('/notifications?missing=1', $this->api('GET', "/n/$inbox")->headers['Location']);
        $this->actAs($this->emp);
        $this->assertSame(1, $this->body($this->api('GET', '/api/shell'))['data']['unread']);
        $this->assertSame("/tasks/$taskId", $this->api('GET', "/n/$inbox")->headers['Location']);
        $this->assertNotNull(Db::value('SELECT readAt FROM inbox_notifications WHERE id = ?', [$inbox]));
        $this->assertSame(0, $this->body($this->api('GET', '/api/notifications'))['data']['unread']);
    }

    public function testActivationCodeFlowCompatibleWithNodeHmac(): void
    {
        \App\Support\Env::set('APP_SECRET', str_repeat('s', 40));
        $new = $this->mkEmp('Шинэ', [], ['passwordHash' => null, 'dataSource' => 'TIMELY', 'phone' => '+976 9911-2233', 'timelyEmployeeId' => '200']);
        $admin = $this->mkEmp('Админ', ['SYSTEM_ADMIN']);
        $issued = Activation::issue($new, $admin);
        $this->assertMatchesRegularExpression('/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/', $issued['code']);
        // Same HMAC as Node: createHmac("sha256", APP_SECRET).update(normalized code)
        $this->assertSame(hash_hmac('sha256', str_replace('-', '', $issued['code']), str_repeat('s', 40)), Db::value('SELECT codeHash FROM employee_invitations'));

        $this->jar = [];
        $this->jar['mixel_csrf'] = \App\Security\Csrf::newToken();
        // Phone + code typed into the login form → step 2
        $raw = $this->api('POST', '/api/auth/login', ['login' => '99112233', 'password' => $issued['code']]);
        $r = $this->body($raw);
        $this->assertSame(200, $raw->status, $raw->body);
        $this->assertSame(2, $r['data']['step']);
        $this->assertTrue($r['data']['phoneLogin']);
        $bad = $this->api('POST', '/api/auth/activate', ['step' => '2', 'code' => $issued['code'], 'loginName' => 'other', 'password' => 'Good-pass-2026', 'confirm' => 'Good-pass-2026']);
        $this->assertSame('Timely-д бүртгэлтэй дугаараа ашиглана уу.', $this->body($bad)['error']['message']);
        $ok = $this->api('POST', '/api/auth/activate', ['step' => '2', 'code' => $issued['code'], 'loginName' => '99112233', 'password' => 'Good-pass-2026', 'confirm' => 'Good-pass-2026']);
        $this->assertSame('/?ok=activated', $this->body($ok)['data']['next'], $ok->body);
        $this->assertArrayHasKey('mixel_session', $this->jar);
        $this->assertSame('99112233', Db::value('SELECT loginName FROM employees WHERE id = ?', [$new]));
        $this->assertStringStartsWith('$2b$', (string) Db::value('SELECT passwordHash FROM employees WHERE id = ?', [$new]));
        // single use
        $again = $this->api('POST', '/api/auth/activate', ['code' => $issued['code']]);
        $this->assertSame(400, $again->status);
    }
}
