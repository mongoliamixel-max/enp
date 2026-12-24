<?php

declare(strict_types=1);

namespace Tests;

use App\Http\Request;
use App\Http\Response;
use App\Kernel;
use App\Security\RateLimiter;
use App\Support\Clock;
use App\Support\Db;
use PHPUnit\Framework\TestCase;

/**
 * Integration test base (port of tests/helpers.ts): wipes the _test database
 * between tests, re-creates reference data, and offers helpers to build
 * employees and call the API through the real Kernel (no web server).
 */
abstract class DbTestCase extends TestCase
{
    private const TABLES = [
        'btgt_sync_tasks', 'btgt_sync_jobs', 'btgt_order_items', 'btgt_orders', 'btgt_shipments', 'btgt_products',
        'btgt_customer_assignments', 'btgt_employee_assignments', 'btgt_customers', 'btgt_employees',
        'attendance_compliance_results', 'attendance_schedule_assignments', 'attendance_schedules',
        'btgt_sales_departments', 'btgt_sales_channels', 'btgt_connection', 'attendance_reminder_events',
        'timely_request_events', 'task_events', 'requests', 'task_assignees', 'tasks', 'notifications',
        'inbox_notifications', 'push_subscriptions', 'scheduled_notification_recipients', 'scheduled_notifications',
        'job_locks', 'job_runs', 'automation_rules', 'employee_invitations', 'integration_logs', 'sync_runs',
        'audit_logs', 'sessions', 'manager_scopes', 'employee_roles', 'employees', 'departments', 'system_settings',
    ];

    protected function setUp(): void
    {
        parent::setUp();
        if (!getenv('DATABASE_URL')) {
            $this->markTestSkipped('TEST_DATABASE_URL тохируулаагүй (интеграцийн тест).');
        }
        $db = Db::databaseName();
        if (!str_ends_with($db, '_test')) {
            throw new \RuntimeException('Refusing to wipe a non-test database');
        }
        self::migrateOnce();
        Db::pdo()->exec('SET FOREIGN_KEY_CHECKS = 0');
        foreach (self::TABLES as $t) {
            Db::pdo()->exec("DELETE FROM `$t`");
        }
        Db::pdo()->exec('SET FOREIGN_KEY_CHECKS = 1');
        foreach (['SYSTEM_ADMIN' => 'Системийн админ', 'MANAGER' => 'Менежер', 'EMPLOYEE' => 'Ажилтан'] as $code => $name) {
            if (!Db::value('SELECT id FROM roles WHERE code = ?', [$code])) {
                Db::insert('roles', ['code' => $code, 'name' => $name]);
            }
        }
        RateLimiter::cleanup(true);
        Clock::freeze(null);
    }

    private static bool $migrated = false;

    /** The PHP version's own non-destructive migrations (new tables only), once per run, test DB only. */
    private static function migrateOnce(): void
    {
        if (!self::$migrated) {
            \App\Support\Migrations::apply();
            self::$migrated = true;
        }
    }

    protected function tearDown(): void
    {
        Clock::freeze(null);
        parent::tearDown();
    }

    protected function mkDept(string $name): string
    {
        return Db::insert('departments', ['name' => $name, 'code' => 'D-' . substr(bin2hex(random_bytes(4)), 0, 8), 'createdAt' => Clock::db()]);
    }

    /** @param list<string> $roles */
    protected function mkEmp(string $name, array $roles = [], array $data = []): string
    {
        $id = Db::insert('employees', $data + [
            'employeeCode' => 'E-' . bin2hex(random_bytes(4)),
            'fullName' => $name,
            'firstName' => $name,
            'passwordHash' => '$2a$04$testtesttesttesttesttu1Yp1xCwqZ2Kq5o3o9pVd6cM3x2a3b4',
            'createdAt' => Clock::db(),
            'updatedAt' => Clock::db(),
        ]);
        foreach (array_unique(['EMPLOYEE', ...$roles]) as $code) {
            Db::insert('employee_roles', ['employeeId' => $id, 'roleId' => Db::value('SELECT id FROM roles WHERE code = ?', [$code])], false);
        }
        return $id;
    }

    /**
     * Call the API through the Kernel. Cookies persist in $this->jar between calls
     * (like a browser); CSRF header is added automatically unless $csrf === false.
     */
    protected array $jar = [];

    protected function api(string $method, string $path, array $body = [], bool $csrf = true, array $headers = []): Response
    {
        $h = $headers + ['origin' => 'http://localhost:8000', 'host' => 'localhost:8000', 'user-agent' => 'phpunit'];
        if ($csrf && isset($this->jar['mixel_csrf'])) {
            $h['x-csrf-token'] = $this->jar['mixel_csrf'];
        }
        [$p, $q] = array_pad(explode('?', $path, 2), 2, '');
        parse_str($q, $query);
        $req = new Request(strtoupper($method), $p, $query, $h, $this->jar, $body ? (string) json_encode($body) : '', '127.0.0.1');
        $res = Kernel::create()->handle($req);
        foreach ($res->cookies as $c) {
            [$pair] = explode(';', $c, 2);
            [$k, $v] = explode('=', $pair, 2);
            $k = rawurldecode($k);
            if (str_contains($c, 'Max-Age=0')) {
                unset($this->jar[$k]);
            } else {
                $this->jar[$k] = rawurldecode($v);
            }
        }
        return $res;
    }

    /** Sign in as an employee (session cookie + CSRF cookie in the jar), like a browser after login. */
    protected function actAs(string $employeeId): void
    {
        $this->jar = [];
        $s = \App\Auth\Sessions::create($employeeId, 'phpunit');
        $this->jar['mixel_session'] = $s['token'];
        $this->jar['mixel_csrf'] = \App\Security\Csrf::newToken();
    }

    /** Decoded JSON body of a response. */
    protected function body(Response $r): array
    {
        return json_decode($r->body, true) ?? [];
    }
}
