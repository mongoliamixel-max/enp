<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Auth\Passwords;
use App\Support\Db;
use Tests\DbTestCase;

/**
 * Every GET endpoint the React management pages load answers for an admin,
 * returns the fields the pages render, and never leaks secrets. Also checks
 * the CLI cron runner's guards (it must never run from the web).
 */
final class PagesApiTest extends DbTestCase
{
    private string $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $dept = $this->mkDept('Борлуулалт');
        $this->admin = $this->mkEmp('Админ', ['SYSTEM_ADMIN'], ['departmentId' => $dept, 'loginName' => 'admin', 'passwordHash' => Passwords::hash('Admin-pass-1', 4)]);
    }

    public function testManagementPageEndpointsAnswerWithoutSecrets(): void
    {
        $this->actAs($this->admin);
        $paths = [
            '/api/management/dashboard', '/api/management/employees', '/api/management/departments', '/api/management/permissions',
            '/api/management/audit-logs', '/api/management/audit-logs?tab=system', '/api/management/settings', '/api/management/tasks',
            '/api/management/timely', '/api/management/notifications', '/api/management/notifications?tab=recurring', '/api/management/notifications?tab=failed',
            '/api/management/notifications/new-form', '/api/management/notifications/history', '/api/management/notifications/rules',
            '/api/management/notifications/devices', '/api/management/employees/' . $this->admin,
        ];
        foreach (['overview', 'live', 'products', 'channels', 'reps', 'customers', 'invoices', 'sync', 'settings'] as $tab) {
            $paths[] = '/api/management/sales-analytics?tab=' . $tab;
        }
        foreach ($paths as $p) {
            $r = $this->api('GET', $p);
            $this->assertSame(200, $r->status, $p . ' ' . $r->body);
            foreach (['passwordHash', 'apiKey', 'sessionData', 'privateKey', 'VAPID_PRIVATE', 'checkedKeyHash'] as $bad) {
                $this->assertStringNotContainsString($bad, $r->body, "$p leaks $bad");
            }
        }
    }

    public function testRulesAndTasksPayloadsCarryWhatThePagesRender(): void
    {
        $this->actAs($this->admin);
        $rules = $this->body($this->api('GET', '/api/management/notifications/rules'))['data'];
        $this->assertContains('TASK_ASSIGNED', $rules['events']);
        $this->assertArrayHasKey('label', $rules['info']['TASK_ASSIGNED']);
        $this->assertNotSame('', $rules['templates']['TASK_ASSIGNED']['title']);
        $this->assertArrayHasKey('TASK_ASSIGNED', $rules['rules']);

        $taskId = Db::insert('tasks', ['code' => 'T-1', 'title' => 'Тест ажил', 'creatorId' => $this->admin, 'status' => 'ACTIVE', 'isTest' => 1, 'deadline' => '2026-12-31 10:00:00.000', 'createdAt' => '2026-12-24 01:00:00.000', 'updatedAt' => '2026-12-24 01:00:00.000']);
        $t = $this->body($this->api('GET', '/api/management/tasks'))['data']['tasks'][0];
        $this->assertSame($taskId, $t['id']);
        $this->assertTrue($t['isTest']);
        $this->assertStringStartsWith('2026-12-31T10:00:00', $t['deadline']);
    }

    public function testCronRunnerRefusesWebAndHonoursDisableSwitch(): void
    {
        $runner = dirname(__DIR__, 2) . '/cron/jobs.php';
        $src = (string) file_get_contents($runner);
        // First statement after declare(): refuse any non-CLI SAPI before loading the app.
        $this->assertMatchesRegularExpression('/^<\?php\s+declare\(strict_types=1\);\s+\/\*.*?\*\/\s+if \(PHP_SAPI !== \'cli\'/s', $src);
        $this->assertStringContainsString('CRON_ENABLED', $src);
        $this->assertStringNotContainsString('while (true)', $src);
        $this->assertFileExists(dirname(__DIR__, 2) . '/cron/.htaccess');

        $php = PHP_BINARY;
        $env = ['CRON_ENABLED' => 'false'] + getenv();
        $p = proc_open([$php, $runner], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, $env);
        $out = stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        $this->assertSame(0, proc_close($p));
        $this->assertStringContainsString('CRON_ENABLED=false', (string) $out);
    }
}
