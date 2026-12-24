<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Activation;
use App\Auth\Actor;
use App\Auth\PasswordAdmin;
use App\Btgt\Config as BtgtConfig;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Integrations\Timely\Sync as TimelySync;
use App\Jobs\Scheduler;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\EnvCheck;
use App\Support\Env;
use App\Support\Health;
use App\Support\Settings;
use App\Work\Directory;
use App\Work\Employees;
use App\Work\Tasks;

/**
 * Management area (SYSTEM_ADMIN only — enforced by the route table):
 * dashboard, employees, departments, permissions, audit logs, settings,
 * tasks overview and manual job runs (src/app/management/*, actions/admin.ts,
 * actions/password.ts). Responses never contain password hashes, tokens,
 * API keys or VAPID private keys.
 */
final class ManagementController
{
    private static function actor(Request $req): Actor
    {
        return $req->attrs['actor'];
    }

    private static function pageOf(?string $v, int $pages): int
    {
        $n = $v !== null && preg_match('/^\s*-?\d+/', $v) ? (int) $v : 1;
        return max(1, min($n, max(1, $pages)));
    }

    private static function roleCodes(string $employeeId): array
    {
        return array_column(Db::all('SELECT r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = ?', [$employeeId]), 'code');
    }

    private static function departments(): array
    {
        return Db::all('SELECT id, name FROM departments ORDER BY name ASC');
    }

    // ------------------------------------------------------------------ dashboard

    public static function dashboard(Request $req): Response
    {
        $now = Clock::now();
        $todayStart = Clock::at(Clock::ubDay($now), '00:00');
        $h = Health::system($now);
        return Response::json([
            'health' => $h,
            'active' => (int) Db::value("SELECT COUNT(*) FROM employees WHERE isActive = 1 AND employmentStatus = 'ACTIVE'"),
            'pending' => (int) Db::value('SELECT COUNT(*) FROM employees WHERE isActive = 1 AND passwordHash IS NULL'),
            'openTasks' => (int) Db::value("SELECT COUNT(*) FROM task_assignees a JOIN tasks t ON t.id = a.taskId WHERE a.status IN ('NEW','ACCEPTED','IN_PROGRESS') AND t.status = 'ACTIVE'"),
            'sentToday' => (int) Db::value("SELECT COUNT(*) FROM notifications WHERE status = 'SENT' AND sentAt >= ?", [Clock::db($todayStart)]),
            'failed' => (int) Db::value("SELECT COUNT(*) FROM notifications WHERE status = 'FAILED' AND createdAt >= ?", [Clock::db($now->modify('-7 days'))]),
            'scheduled' => (int) Db::value("SELECT COUNT(*) FROM scheduled_notifications WHERE status = 'ACTIVE'"),
        ]);
    }

    // ------------------------------------------------------------------ employees

    /** Why the signed-in admin may not reset this account (null = allowed). The server re-checks on submit. */
    private static function resetBlock(Actor $me, bool $meCanReset, array $e, array $roles): ?string
    {
        $p = PasswordAdmin::permission($me->roles, $meCanReset, $me->id, $e['id'], $roles);
        if ($p === 'self') {
            return 'Өөрийн нууц үгийг «Бүртгэл» хэсгээс солино уу.';
        }
        if ($p === 'admin-target') {
            return 'Өөр админы нууц үг солихын тулд «Админы нууц үг солих» тусгай эрх шаардлагатай. Уг эрхтэй админд хандана уу.';
        }
        if ($p !== 'ok') {
            return 'Нууц үг солих эрх танд алга.';
        }
        if (!$e['isActive']) {
            return 'Хандалт хаагдсан ажилтны нууц үгийг солих боломжгүй.';
        }
        if (!$e['hasPassword'] || (!$e['loginName'] && !$e['email'])) {
            return 'Ажилтан бүртгэлээ идэвхжүүлээгүй. Дэлгэрэнгүй хуудаснаас идэвхжүүлэх код үүсгэнэ үү.';
        }
        return null;
    }

    public static function employees(Request $req): Response
    {
        $me = self::actor($req);
        $meCanReset = (bool) Db::value('SELECT canResetAdminPasswords FROM employees WHERE id = ?', [$me->id]);
        $q = mb_substr(trim((string) $req->query('q', '')), 0, 60);
        $dept = (string) $req->query('dept', '');
        $pos = (string) $req->query('pos', '');
        $status = (string) $req->query('status', '');
        $access = (string) $req->query('access', '');
        $w = [];
        $p = [];
        if ($q !== '') {
            $w[] = '(e.fullName LIKE ? OR e.firstName LIKE ? OR e.lastName LIKE ?)';
            $like = '%' . addcslashes($q, '%_\\') . '%';
            array_push($p, $like, $like, $like);
        }
        if ($dept !== '') {
            $w[] = 'e.departmentId = ?';
            $p[] = $dept;
        }
        if ($pos !== '') {
            $w[] = 'e.position = ?';
            $p[] = $pos;
        }
        if ($status === 'active') {
            $w[] = "e.employmentStatus = 'ACTIVE'";
        } elseif ($status === 'inactive') {
            $w[] = "e.employmentStatus <> 'ACTIVE'";
        }
        $accessWhere = [
            'ACTIVE' => 'e.isActive = 1 AND e.passwordHash IS NOT NULL',
            'PENDING' => 'e.isActive = 1 AND e.passwordHash IS NULL',
            'SUSPENDED' => 'e.isActive = 0 AND e.accessSuspended = 1',
            'DISABLED' => 'e.isActive = 0 AND e.accessSuspended = 0',
        ];
        if (isset($accessWhere[$access])) {
            $w[] = $accessWhere[$access];
        }
        $where = $w ? 'WHERE ' . implode(' AND ', $w) : '';
        $and = $w ? 'AND' : 'WHERE';
        $total = (int) Db::value("SELECT COUNT(*) FROM employees e $where", $p);
        $linked = (int) Db::value("SELECT COUNT(*) FROM employees e $where $and e.timelyEmployeeId IS NOT NULL AND e.isTestParticipant = 0 AND e.dataSource NOT IN ('MOCK','TEST')", $p);
        $pending = (int) Db::value("SELECT COUNT(*) FROM employees e $where $and e.isActive = 1 AND e.passwordHash IS NULL", $p);
        $pageSize = 25;
        $pages = max(1, (int) ceil($total / $pageSize));
        $page = self::pageOf($req->query('page'), $pages);
        $rows = Db::all(
            "SELECT e.id, e.fullName, e.position, e.employmentStatus, e.timelyStatusLabel, e.timelyEmployeeId, e.isActive, e.accessSuspended,
                    (e.passwordHash IS NOT NULL) AS hasPassword, e.loginName, e.email, e.notificationsEnabled, e.assignable, e.isTestParticipant, e.dataSource,
                    d.name AS departmentName
             FROM employees e LEFT JOIN departments d ON d.id = e.departmentId $where
             ORDER BY e.isActive DESC, e.fullName ASC, e.id ASC LIMIT $pageSize OFFSET " . (($page - 1) * $pageSize),
            $p,
        );
        $ids = array_column($rows, 'id');
        $roles = [];
        if ($ids) {
            foreach (Db::all('SELECT er.employeeId, r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId IN (' . Db::in($ids) . ')', $ids) as $r) {
                $roles[$r['employeeId']][] = $r['code'];
            }
        }
        $view = array_map(function ($e) use ($roles, $me, $meCanReset) {
            $rc = $roles[$e['id']] ?? [];
            return [
                'id' => $e['id'], 'fullName' => $e['fullName'], 'position' => $e['position'], 'employmentStatus' => $e['employmentStatus'],
                'timelyStatusLabel' => $e['timelyStatusLabel'], 'hasTimely' => $e['timelyEmployeeId'] !== null, 'isActive' => (bool) $e['isActive'],
                'accessSuspended' => (bool) $e['accessSuspended'], 'hasPassword' => (bool) $e['hasPassword'], 'loginName' => $e['loginName'], 'email' => $e['email'],
                'notificationsEnabled' => (bool) $e['notificationsEnabled'], 'assignable' => (bool) $e['assignable'], 'isTestParticipant' => (bool) $e['isTestParticipant'],
                'dataSource' => $e['dataSource'], 'department' => $e['departmentName'] !== null ? ['name' => $e['departmentName']] : null, 'roles' => $rc,
                'reset' => self::resetBlock($me, $meCanReset, ['id' => $e['id'], 'isActive' => (bool) $e['isActive'], 'hasPassword' => (bool) $e['hasPassword'], 'loginName' => $e['loginName'], 'email' => $e['email']], $rc),
            ];
        }, $rows);
        $lastRun = Db::one("SELECT status, message, startedAt FROM sync_runs WHERE kind = 'EMPLOYEES' ORDER BY startedAt DESC LIMIT 1");
        return Response::json([
            'total' => $total, 'linked' => $linked, 'pending' => $pending, 'page' => $page, 'pages' => $pages, 'rows' => $view,
            'departments' => self::departments(),
            'positions' => array_column(Db::all('SELECT DISTINCT position FROM employees WHERE position IS NOT NULL ORDER BY position ASC LIMIT 200'), 'position'),
            'lastSyncAt' => Settings::get('timely.lastSyncAt'),
            'lastRun' => $lastRun ? ['status' => $lastRun['status'], 'message' => $lastRun['message'], 'startedAt' => Clock::isoFromDb($lastRun['startedAt'])] : null,
            'allowed' => TimelySync::allowed(),
        ]);
    }

    public static function employee(Request $req): Response
    {
        $me = self::actor($req);
        $id = $req->params['id'];
        $e = Db::one(
            'SELECT e.*, d.name AS departmentName, m.fullName AS managerName FROM employees e
             LEFT JOIN departments d ON d.id = e.departmentId LEFT JOIN employees m ON m.id = e.managerId WHERE e.id = ?',
            [$id],
        );
        if (!$e) {
            throw HttpError::notFound();
        }
        $roles = self::roleCodes($id);
        $meCanReset = (bool) Db::value('SELECT canResetAdminPasswords FROM employees WHERE id = ?', [$me->id]);
        $perm = PasswordAdmin::permission($me->roles, $meCanReset, $me->id, $id, $roles);
        $resetBlocked = match (true) {
            $perm === 'self' => 'Өөрийн нууц үгийг «Бүртгэл» хэсгээс солино уу.',
            $perm === 'admin-target' => 'Өөр админы нууц үг солихын тулд «Админы нууц үг солих» тусгай эрх шаардлагатай.',
            !$e['isActive'] => 'Хандалт хаагдсан ажилтны нууц үгийг солих боломжгүй.',
            !$e['passwordHash'] || (!$e['loginName'] && !$e['email']) => 'Ажилтан бүртгэлээ идэвхжүүлээгүй. Доорх идэвхжүүлэх кодыг ашиглана уу.',
            default => null,
        };
        $managers = array_values(array_filter(Directory::pickerPeople($me, 'manager'), fn ($m) => $m['id'] !== $id));
        if ($e['managerId'] && !in_array($e['managerId'], array_column($managers, 'id'), true)) {
            array_unshift($managers, ['id' => $e['managerId'], 'name' => $e['managerName'], 'department' => null, 'departmentId' => null, 'position' => null]);
        }
        $history = Db::all(
            'SELECT a.id, a.status, a.createdAt, t.id AS taskId, t.title, t.status AS taskStatus, c.fullName AS creatorName
             FROM task_assignees a JOIN tasks t ON t.id = a.taskId JOIN employees c ON c.id = t.creatorId
             WHERE a.employeeId = ? ORDER BY a.createdAt DESC LIMIT 20',
            [$id],
        );
        return Response::json([
            'employee' => [
                'id' => $e['id'], 'fullName' => $e['fullName'], 'position' => $e['position'], 'phone' => $e['phone'], 'loginName' => $e['loginName'], 'email' => $e['email'],
                'department' => $e['departmentName'] !== null ? ['name' => $e['departmentName']] : null,
                'manager' => $e['managerId'] ? ['id' => $e['managerId'], 'fullName' => $e['managerName']] : null, 'managerId' => $e['managerId'],
                'employmentStatus' => $e['employmentStatus'], 'timelyStatusLabel' => $e['timelyStatusLabel'], 'timelyEmployeeId' => $e['timelyEmployeeId'] !== null ? (string) $e['timelyEmployeeId'] : null,
                'isActive' => (bool) $e['isActive'], 'accessSuspended' => (bool) $e['accessSuspended'], 'hasPassword' => $e['passwordHash'] !== null,
                'isTestParticipant' => (bool) $e['isTestParticipant'], 'dataSource' => $e['dataSource'], 'assignable' => (bool) $e['assignable'],
                'notificationsEnabled' => (bool) $e['notificationsEnabled'], 'canResetAdminPasswords' => (bool) $e['canResetAdminPasswords'],
                'lastActivityAt' => Clock::isoFromDb($e['lastActivityAt']), 'timelySyncedAt' => Clock::isoFromDb($e['timelySyncedAt']),
                'timelyMissingCount' => (int) $e['timelyMissingCount'], 'deactivatedAt' => Clock::isoFromDb($e['deactivatedAt']), 'deactivationReason' => $e['deactivationReason'],
                'roles' => $roles,
                'scopeIds' => array_column(Db::all('SELECT departmentId FROM manager_scopes WHERE employeeId = ?', [$id]), 'departmentId'),
            ],
            'meId' => $me->id,
            'canGrant' => $meCanReset,
            'resetBlocked' => $resetBlocked,
            'departments' => self::departments(),
            'managers' => $managers,
            'sessions' => (int) Db::value('SELECT COUNT(*) FROM sessions WHERE employeeId = ? AND expiresAt > ?', [$id, Clock::db()]),
            'history' => array_map(fn ($a) => [
                'id' => $a['id'], 'status' => $a['status'], 'createdAt' => Clock::isoFromDb($a['createdAt']),
                'task' => ['id' => $a['taskId'], 'title' => $a['title'], 'status' => $a['taskStatus'], 'creator' => ['fullName' => $a['creatorName']]],
            ], $history),
            'appUrl' => Env::appUrl(),
        ]);
    }

    public static function departmentList(Request $req): Response
    {
        return Response::json(['departments' => self::departments()]);
    }

    public static function issueCode(Request $req): Response
    {
        $r = Activation::issue($req->params['id'], self::actor($req)->id);
        return Response::json(['code' => $r['code'], 'expiresAt' => Clock::iso($r['expiresAt'])], 200, $r['purpose'] === 'RESET' ? 'Нууц үг сэргээх код' : 'Идэвхжүүлэх код');
    }

    private static function requireEmployee(string $id): void
    {
        if (!Db::value('SELECT 1 FROM employees WHERE id = ?', [$id])) {
            throw new HttpError('Ажилтан олдсонгүй.');
        }
    }

    public static function setRoles(Request $req): Response
    {
        self::requireEmployee($req->params['id']);
        Employees::setRoles($req->params['id'], self::actor($req)->id, $req->list('roles'));
        return Response::ok('Эрхийг хадгаллаа.');
    }

    public static function setScope(Request $req): Response
    {
        self::requireEmployee($req->params['id']);
        Employees::setManagerScope($req->params['id'], self::actor($req)->id, $req->list('departments'));
        return Response::ok('Хариуцах хэлтсийг хадгаллаа.');
    }

    public static function setManager(Request $req): Response
    {
        $a = self::actor($req);
        self::requireEmployee($req->params['id']);
        $requested = array_slice($req->list('managerId'), 0, 1);
        $managerId = $requested ? (Directory::filterEligible($a, 'manager', $requested)[0] ?? null) : null;
        if ($requested && !$managerId) {
            throw new HttpError('Сонгосон хүн менежер эрхгүй эсвэл идэвхгүй байна.');
        }
        Employees::setDirectManager($req->params['id'], $a->id, $managerId);
        return Response::ok('Хариуцсан удирдлагыг хадгаллаа.');
    }

    public static function setFlags(Request $req): Response
    {
        Employees::setFlags($req->params['id'], self::actor($req)->id, $req->boolField('assignable'), $req->boolField('notificationsEnabled'));
        return Response::ok('Тохиргоог хадгаллаа.');
    }

    public static function deactivate(Request $req): Response
    {
        $status = $req->str('status') === 'SUSPENDED' ? 'SUSPENDED' : 'TERMINATED';
        Employees::deactivate($req->params['id'], self::actor($req)->id, trim($req->str('reason', 200)) ?: 'Админ хаасан', $status);
        return Response::ok('Хандалтыг хаалаа. Бүх төхөөрөмжөөс гаргалаа.');
    }

    public static function reactivate(Request $req): Response
    {
        self::requireEmployee($req->params['id']);
        Employees::reactivate($req->params['id'], self::actor($req)->id);
        return Response::ok('Хандалтыг сэргээлээ.');
    }

    public static function createEmployee(Request $req): Response
    {
        $a = self::actor($req);
        $lastName = trim($req->str('lastName'));
        $firstName = trim($req->str('firstName'));
        if (mb_strlen($firstName) < 2) {
            throw new HttpError('Нэрийг бичнэ үү.');
        }
        $dept = $req->str('departmentId');
        if ($dept !== '' && !Db::value('SELECT 1 FROM departments WHERE id = ?', [$dept])) {
            throw new HttpError('Хэлтэс олдсонгүй.');
        }
        $roleId = Db::value("SELECT id FROM roles WHERE code = 'EMPLOYEE'");
        if (!$roleId) {
            throw new \RuntimeException('EMPLOYEE role missing');
        }
        $id = Tasks::withUniqueCode('M', function (string $code) use ($lastName, $firstName, $req, $dept, $roleId) {
            return Db::transaction(function () use ($code, $lastName, $firstName, $req, $dept, $roleId) {
                $now = Clock::db();
                $position = mb_substr(trim($req->str('position')), 0, 120);
                $id = Db::insert('employees', [
                    'employeeCode' => $code, 'firstName' => $firstName, 'lastName' => $lastName !== '' ? $lastName : null,
                    'fullName' => mb_substr(trim(implode(' ', array_filter([$lastName, $firstName]))), 0, 120),
                    'position' => $position !== '' ? $position : null, 'phone' => Activation::normalizePhone($req->str('phone')),
                    'departmentId' => $dept !== '' ? $dept : null, 'dataSource' => 'MANUAL', 'createdAt' => $now, 'updatedAt' => $now,
                ]);
                Db::insert('employee_roles', ['employeeId' => $id, 'roleId' => $roleId, 'createdAt' => $now], false);
                return $id;
            });
        });
        Audit::log($a->id, 'EMPLOYEE_CREATED', 'EMPLOYEE', $id, ['source' => 'MANUAL']);
        return Response::json(['redirect' => "/management/employees/$id?ok=employee_created"], 200, 'Хадгаллаа.');
    }

    public static function createDepartment(Request $req): Response
    {
        $a = self::actor($req);
        $name = trim($req->str('name'));
        if (mb_strlen($name) < 2) {
            throw new HttpError('Хэлтсийн нэрийг бичнэ үү.');
        }
        if (Db::value('SELECT 1 FROM departments WHERE name = ?', [$name])) {
            throw new HttpError('Ийм нэртэй хэлтэс байна.');
        }
        $id = Tasks::withUniqueCode('D', fn (string $code) => Db::insert('departments', ['name' => mb_substr($name, 0, 120), 'code' => $code, 'createdAt' => Clock::db()]));
        Audit::log($a->id, 'DEPARTMENT_CREATED', 'DEPARTMENT', $id);
        return Response::ok('Хэлтэс нэмэгдлээ.');
    }

    public static function resetPassword(Request $req): Response
    {
        $r = PasswordAdmin::reset(self::actor($req), $req->params['id'], $req->str('password', 200), $req->str('confirm', 200), $req->boolField('mustChange'), $req->str('actorPassword', 200));
        return Response::ok('Нууц үг солигдлоо. ' . $r['sessionsRevoked'] . ' төхөөрөмжөөс гаргалаа.' . ($r['mustChange'] ? ' Ажилтан дараа нэвтрэхдээ шинэ нууц үг сонгоно.' : '') . ' Шинэ нууц үгийг ажилтанд биечлэн эсвэл найдвартай сувгаар өгнө үү.');
    }

    public static function adminResetRight(Request $req): Response
    {
        $value = $req->boolField('value');
        PasswordAdmin::setAdminResetRight(self::actor($req), $req->params['id'], $value);
        return Response::ok($value ? 'Админы нууц үг солих эрх олголоо.' : 'Эрхийг хаслаа.');
    }

    // ------------------------------------------------------------------ permissions

    public static function permissions(Request $req): Response
    {
        $people = Db::all(
            "SELECT e.id, e.fullName, e.position,
                    (SELECT COUNT(*) FROM employees x WHERE x.managerId = e.id AND x.isActive = 1) AS reports
             FROM employees e WHERE e.isActive = 1 AND EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = e.id AND r.code IN ('MANAGER','SYSTEM_ADMIN'))
             ORDER BY e.fullName ASC",
        );
        $ids = array_column($people, 'id');
        $roles = $scopes = [];
        if ($ids) {
            foreach (Db::all('SELECT er.employeeId, r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId IN (' . Db::in($ids) . ')', $ids) as $r) {
                $roles[$r['employeeId']][] = $r['code'];
            }
            foreach (Db::all('SELECT ms.employeeId, d.name FROM manager_scopes ms JOIN departments d ON d.id = ms.departmentId WHERE ms.employeeId IN (' . Db::in($ids) . ') ORDER BY d.name', $ids) as $r) {
                $scopes[$r['employeeId']][] = $r['name'];
            }
        }
        $departments = Db::all("SELECT d.id, d.name, (SELECT COUNT(*) FROM employees e WHERE e.departmentId = d.id AND e.isActive = 1) AS employees FROM departments d ORDER BY d.name ASC");
        $managersOf = [];
        foreach (Db::all('SELECT ms.departmentId, e.fullName FROM manager_scopes ms JOIN employees e ON e.id = ms.employeeId WHERE e.isActive = 1') as $r) {
            $managersOf[$r['departmentId']][] = $r['fullName'];
        }
        return Response::json([
            'people' => array_map(fn ($p) => ['id' => $p['id'], 'fullName' => $p['fullName'], 'position' => $p['position'], 'roles' => $roles[$p['id']] ?? [], 'scopes' => $scopes[$p['id']] ?? [], 'reports' => (int) $p['reports']], $people),
            'departments' => array_map(fn ($d) => ['id' => $d['id'], 'name' => $d['name'], 'employees' => (int) $d['employees'], 'managers' => $managersOf[$d['id']] ?? []], $departments),
        ]);
    }

    // ------------------------------------------------------------------ audit logs

    public static function auditLogs(Request $req): Response
    {
        $tab = $req->query('tab') === 'system' ? 'system' : 'audit';
        $from = (string) $req->query('from', '');
        $to = (string) $req->query('to', '');
        $w = [];
        $p = [];
        if ($from !== '' && ($f = Clock::parseInput($from . 'T00:00'))) {
            $w[] = 'x.createdAt >= ?';
            $p[] = Clock::db($f);
        }
        if ($to !== '' && ($t = Clock::parseInput($to . 'T23:59'))) {
            $w[] = 'x.createdAt <= ?';
            $p[] = Clock::db($t);
        }
        $pageSize = 40;
        if ($tab === 'system') {
            $level = (string) $req->query('level', '');
            if ($level !== '') {
                $w[] = 'x.level = ?';
                $p[] = $level;
            }
            $where = $w ? 'WHERE ' . implode(' AND ', $w) : '';
            $total = (int) Db::value("SELECT COUNT(*) FROM integration_logs x $where", $p);
            $pages = max(1, (int) ceil($total / $pageSize));
            $page = self::pageOf($req->query('page'), $pages);
            $rows = Db::all("SELECT x.id, x.createdAt, x.level, x.integration, x.operation, x.httpStatus, x.message FROM integration_logs x $where ORDER BY x.createdAt DESC LIMIT $pageSize OFFSET " . (($page - 1) * $pageSize), $p);
            foreach ($rows as &$r) {
                $r['createdAt'] = Clock::isoFromDb($r['createdAt']);
                $r['httpStatus'] = $r['httpStatus'] !== null ? (int) $r['httpStatus'] : null;
            }
            return Response::json(['tab' => $tab, 'total' => $total, 'page' => $page, 'pages' => $pages, 'rows' => $rows]);
        }
        $action = mb_substr((string) $req->query('action', ''), 0, 40);
        if ($action !== '') {
            $w[] = 'x.action LIKE ?';
            $p[] = '%' . addcslashes($action, '%_\\') . '%';
        }
        $where = $w ? 'WHERE ' . implode(' AND ', $w) : '';
        $total = (int) Db::value("SELECT COUNT(*) FROM audit_logs x $where", $p);
        $pages = max(1, (int) ceil($total / $pageSize));
        $page = self::pageOf($req->query('page'), $pages);
        $rows = Db::all("SELECT x.id, x.createdAt, x.action, x.entityType, a.fullName AS actorName FROM audit_logs x LEFT JOIN employees a ON a.id = x.actorId $where ORDER BY x.createdAt DESC LIMIT $pageSize OFFSET " . (($page - 1) * $pageSize), $p);
        return Response::json([
            'tab' => $tab, 'total' => $total, 'page' => $page, 'pages' => $pages,
            'rows' => array_map(fn ($r) => ['id' => $r['id'], 'createdAt' => Clock::isoFromDb($r['createdAt']), 'action' => $r['action'], 'entityType' => $r['entityType'], 'actor' => $r['actorName'] !== null ? ['fullName' => $r['actorName']] : null], $rows),
        ]);
    }

    // ------------------------------------------------------------------ settings & jobs

    private static function maskUser(string $u): string
    {
        if ($u === '') {
            return '';
        }
        if (mb_strlen($u) <= 3) {
            return '•••';
        }
        return mb_substr($u, 0, 2) . '•••' . mb_substr($u, -1);
    }

    public static function settings(Request $req): Response
    {
        $btgt = BtgtConfig::env();
        $conn = Db::one("SELECT status, lastLoginAt FROM btgt_connection WHERE id = 'default'");
        $base = parse_url($btgt['baseUrl']);
        $runs = Db::all('SELECT id, job, `trigger`, dryRun, status, summary, startedAt, finishedAt FROM job_runs ORDER BY startedAt DESC LIMIT 15');
        return Response::json([
            'settings' => Settings::publicView(),
            'departments' => array_map(fn ($d) => ['id' => $d['id'], 'name' => $d['name'], 'employees' => (int) $d['employees']], Db::all('SELECT d.id, d.name, (SELECT COUNT(*) FROM employees e WHERE e.departmentId = d.id AND e.isActive = 1) AS employees FROM departments d ORDER BY d.name ASC')),
            'runs' => array_map(fn ($r) => ['id' => $r['id'], 'trigger' => $r['trigger'], 'dryRun' => (bool) $r['dryRun'], 'status' => $r['status'], 'summary' => $r['summary'], 'startedAt' => Clock::isoFromDb($r['startedAt']), 'finishedAt' => Clock::isoFromDb($r['finishedAt'])], $runs),
            'issues' => EnvCheck::issues(),
            'appUrl' => Env::appUrl(),
            'btgt' => [
                'baseUrl' => is_array($base) && isset($base['scheme'], $base['host']) ? $base['scheme'] . '://' . $base['host'] . (isset($base['port']) ? ':' . $base['port'] : '') : 'Хаяг буруу',
                'maskedUser' => self::maskUser($btgt['username']),
                'missing' => BtgtConfig::missing($btgt),
                'status' => $conn['status'] ?? 'DISCONNECTED',
                'lastLoginAt' => $conn && $conn['lastLoginAt'] ? Clock::isoFromDb($conn['lastLoginAt']) : null,
                'explorerPages' => count($btgt['explorerPages']),
                'writeRequested' => $btgt['writeRequested'],
                'today' => Clock::ubDay(Clock::now()),
            ],
        ]);
    }

    public static function saveSettings(Request $req): Response
    {
        $a = self::actor($req);
        $dates = array_values(array_unique(preg_split('/[\s,;]+/', $req->str('nonWorkingDates', 20000), -1, PREG_SPLIT_NO_EMPTY)));
        $bad = array_values(array_filter($dates, fn ($d) => !preg_match('/^\d{4}-\d{2}-\d{2}$/', $d)));
        if ($bad) {
            throw new HttpError('Огноо буруу: ' . implode(', ', array_slice($bad, 0, 3)) . ' (ЖЖЖЖ-СС-ӨӨ хэлбэрээр)');
        }
        sort($dates);
        $clamp = fn (string $k, int $min, int $max, int $d) => (string) Settings::int($req->str($k), $d, $min, $max);
        Settings::set('employees.requireTimely', $req->boolField('requireTimely') ? 'true' : 'false', $a->id);
        Settings::set('attendance.nonWorkingDates', json_encode($dates), $a->id);
        Settings::set('attendance.windowMinutes', $clamp('windowMinutes', 10, 240, 60), $a->id);
        Settings::set('notify.dueSoonHours', $clamp('dueSoonHours', 1, 168, 24), $a->id);
        Settings::set('notify.confirmAbove', $clamp('confirmAbove', 1, 1000, 20), $a->id);
        Audit::log($a->id, 'SETTINGS_CHANGED', 'SETTINGS', 'system');
        return Response::ok('Системийн тохиргоог хадгаллаа.');
    }

    public static function runJobs(Request $req): Response
    {
        $a = self::actor($req);
        $dry = $req->str('mode') !== 'run';
        @set_time_limit(300);
        $r = Scheduler::run('MANUAL', $dry);
        Audit::log($a->id, $dry ? 'JOBS_DRY_RUN' : 'JOBS_RUN_MANUAL', 'JOB_RUN', $r['runId'], ['status' => $r['status']]);
        if ($r['status'] === 'LOCKED') {
            throw new HttpError('Өөр ажил яг одоо явагдаж байна. Түр хүлээгээд дахин оролдоно уу.');
        }
        $st = $r['status'] === 'SUCCESS' ? 'амжилттай' : ($r['status'] === 'PARTIAL' ? 'зарим алхам алдаатай' : 'алдаатай');
        return Response::ok(($dry ? 'Шалгалт (юу ч илгээгээгүй)' : 'Ажиллуулсан') . ": $st. Дэлгэрэнгүйг доорх түүхээс харна уу.");
    }

    // ------------------------------------------------------------------ tasks overview (read-only)

    public static function tasks(Request $req): Response
    {
        $q = mb_substr(trim((string) $req->query('q', '')), 0, 60);
        $status = (string) $req->query('status', '');
        $dept = (string) $req->query('dept', '');
        $now = Clock::db();
        $w = [];
        $p = [];
        if ($q !== '') {
            $w[] = 't.title LIKE ?';
            $p[] = '%' . addcslashes($q, '%_\\') . '%';
        }
        if ($dept !== '') {
            $w[] = 'EXISTS (SELECT 1 FROM task_assignees a JOIN employees e ON e.id = a.employeeId WHERE a.taskId = t.id AND e.departmentId = ?)';
            $p[] = $dept;
        }
        $open = "('NEW','ACCEPTED','IN_PROGRESS')";
        if ($status === 'open') {
            $w[] = "t.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM task_assignees a WHERE a.taskId = t.id AND a.status IN $open)";
        } elseif ($status === 'overdue') {
            $w[] = "t.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM task_assignees a WHERE a.taskId = t.id AND a.status IN $open AND a.dueAt < ?)";
            $p[] = $now;
        } elseif ($status === 'done') {
            $w[] = "t.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM task_assignees a WHERE a.taskId = t.id AND a.status NOT IN ('DONE','CANCELLED'))";
        } elseif ($status === 'cancelled') {
            $w[] = "t.status = 'CANCELLED'";
        }
        $where = $w ? 'WHERE ' . implode(' AND ', $w) : '';
        $total = (int) Db::value("SELECT COUNT(*) FROM tasks t $where", $p);
        $pageSize = 25;
        $pages = max(1, (int) ceil($total / $pageSize));
        $page = self::pageOf($req->query('page'), $pages);
        $tasks = Db::all("SELECT t.id, t.code, t.title, t.status, t.deadline, t.isTest, t.createdAt, c.fullName AS creatorName FROM tasks t JOIN employees c ON c.id = t.creatorId $where ORDER BY t.createdAt DESC LIMIT $pageSize OFFSET " . (($page - 1) * $pageSize), $p);
        $ids = array_column($tasks, 'id');
        $assignees = [];
        if ($ids) {
            foreach (Db::all('SELECT a.id, a.taskId, a.status, a.dueAt, e.fullName FROM task_assignees a JOIN employees e ON e.id = a.employeeId WHERE a.taskId IN (' . Db::in($ids) . ') ORDER BY a.createdAt ASC', $ids) as $a) {
                $assignees[$a['taskId']][] = ['id' => $a['id'], 'status' => $a['status'], 'dueAt' => Clock::isoFromDb($a['dueAt']), 'employee' => ['fullName' => $a['fullName']]];
            }
        }
        return Response::json([
            'total' => $total, 'page' => $page, 'pages' => $pages, 'departments' => self::departments(),
            'tasks' => array_map(fn ($t) => ['id' => $t['id'], 'code' => $t['code'], 'title' => $t['title'], 'status' => $t['status'], 'deadline' => Clock::isoFromDb($t['deadline']), 'isTest' => (bool) $t['isTest'], 'createdAt' => Clock::isoFromDb($t['createdAt']), 'creator' => ['fullName' => $t['creatorName']], 'assignees' => $assignees[$t['id']] ?? []], $tasks),
        ]);
    }
}
