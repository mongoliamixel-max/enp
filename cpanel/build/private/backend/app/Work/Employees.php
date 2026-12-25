<?php

declare(strict_types=1);

namespace App\Work;

use App\Auth\Activation;
use App\Http\HttpError;
use App\Notifications\Outbox;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;

/** Employee access management, SYSTEM_ADMIN only — callers check the role (src/server/employees.ts). */
final class Employees
{
    public const ROLES = ['SYSTEM_ADMIN', 'MANAGER', 'EMPLOYEE'];

    /** Revoke access immediately; tasks, requests and audit history are preserved. */
    public static function deactivate(string $id, ?string $actorId, string $reason, string $status = 'TERMINATED'): void
    {
        if (!Db::value('SELECT 1 FROM employees WHERE id = ?', [$id])) {
            throw new HttpError('Ажилтан олдсонгүй.');
        }
        if ($actorId === $id) {
            throw new HttpError('Өөрийнхөө хандалтыг хаах боломжгүй.');
        }
        Db::transaction(function () use ($id, $actorId, $reason, $status) {
            $now = Clock::db();
            Db::update('employees', [
                'isActive' => 0,
                // A manual suspension keeps the person employed but is "sticky": the Timely sync never lifts it.
                'employmentStatus' => $status,
                'accessSuspended' => ($status === 'SUSPENDED' && $actorId !== null) ? 1 : 0,
                'deactivatedAt' => $now,
                'deactivationReason' => mb_substr($reason, 0, 200),
            ], ['id' => $id], true);
            Db::run('DELETE FROM sessions WHERE employeeId = ?', [$id]);
            Db::run("UPDATE push_subscriptions SET isActive = 0, revokedAt = ?, revokeReason = 'DEACTIVATED', updatedAt = ? WHERE employeeId = ? AND isActive = 1", [$now, $now, $id]);
        });
        Activation::revokeCodes($id, 'DEACTIVATED');
        $cancelled = Outbox::cancelPending($id, 'Ажилтны хандалт хаагдсан');
        Audit::log($actorId, 'EMPLOYEE_DEACTIVATED', 'EMPLOYEE', $id, ['reason' => $reason, 'status' => $status, 'cancelledNotifications' => $cancelled]);
    }

    public static function reactivate(string $id, string $actorId): void
    {
        Db::update('employees', ['isActive' => 1, 'accessSuspended' => 0, 'employmentStatus' => 'ACTIVE', 'deactivatedAt' => null, 'deactivationReason' => null, 'timelyMissingCount' => 0], ['id' => $id], true);
        Audit::log($actorId, 'EMPLOYEE_REACTIVATED', 'EMPLOYEE', $id);
    }

    /** Replace roles. EMPLOYEE is always kept. An admin cannot remove their own SYSTEM_ADMIN role. */
    public static function setRoles(string $id, string $actorId, array $requested): void
    {
        $roles = array_values(array_unique(['EMPLOYEE', ...array_filter($requested, fn ($r) => in_array($r, self::ROLES, true))]));
        if ($id === $actorId && !in_array('SYSTEM_ADMIN', $roles, true)) {
            throw new HttpError('Өөрийнхөө системийн админ эрхийг хасах боломжгүй.');
        }
        $before = array_column(Db::all('SELECT r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = ?', [$id]), 'code');
        Db::transaction(function () use ($id, $roles) {
            Db::run('DELETE FROM employee_roles WHERE employeeId = ?', [$id]);
            foreach (Db::all('SELECT id, code FROM roles') as $r) {
                if (in_array($r['code'], $roles, true)) {
                    Db::insert('employee_roles', ['employeeId' => $id, 'roleId' => $r['id'], 'createdAt' => Clock::db()], false);
                }
            }
        });
        // A new manager starts with their own department as scope.
        if (in_array('MANAGER', $roles, true) && !in_array('MANAGER', $before, true)) {
            $dept = Db::value('SELECT departmentId FROM employees WHERE id = ?', [$id]);
            if ($dept) {
                Db::run('INSERT IGNORE INTO manager_scopes (employeeId, departmentId, createdAt) VALUES (?, ?, ?)', [$id, $dept, Clock::db()]);
            }
        }
        if (!in_array('MANAGER', $roles, true)) {
            Db::run('DELETE FROM manager_scopes WHERE employeeId = ?', [$id]);
        }
        Audit::log($actorId, 'ROLES_CHANGED', 'EMPLOYEE', $id, ['from' => $before, 'to' => $roles]);
    }

    public static function setManagerScope(string $id, string $actorId, array $departmentIds): void
    {
        $valid = $departmentIds ? array_column(Db::all('SELECT id FROM departments WHERE id IN (' . Db::in($departmentIds) . ')', array_values($departmentIds)), 'id') : [];
        Db::transaction(function () use ($id, $valid) {
            Db::run('DELETE FROM manager_scopes WHERE employeeId = ?', [$id]);
            foreach ($valid as $d) {
                Db::insert('manager_scopes', ['employeeId' => $id, 'departmentId' => $d, 'createdAt' => Clock::db()], false);
            }
        });
        Audit::log($actorId, 'MANAGER_SCOPE_CHANGED', 'EMPLOYEE', $id, ['departments' => count($valid)]);
    }

    public static function setDirectManager(string $id, string $actorId, ?string $managerId): void
    {
        if ($managerId === $id) {
            throw new HttpError('Ажилтан өөрөө өөрийн удирдлага байж болохгүй.');
        }
        if ($managerId && !Db::value('SELECT 1 FROM employees WHERE id = ?', [$managerId])) {
            throw new HttpError('Удирдлага олдсонгүй.');
        }
        Db::update('employees', ['managerId' => $managerId], ['id' => $id], true);
        Audit::log($actorId, 'DIRECT_MANAGER_CHANGED', 'EMPLOYEE', $id);
    }

    /** Administrator switches that are independent of Timely data. */
    public static function setFlags(string $id, string $actorId, bool $assignable, bool $notificationsEnabled): void
    {
        $before = Db::one('SELECT assignable, notificationsEnabled FROM employees WHERE id = ?', [$id]);
        if (!$before) {
            throw new HttpError('Ажилтан олдсонгүй.');
        }
        Db::update('employees', ['assignable' => $assignable ? 1 : 0, 'notificationsEnabled' => $notificationsEnabled ? 1 : 0], ['id' => $id], true);
        if ($before['notificationsEnabled'] && !$notificationsEnabled) {
            Outbox::cancelPending($id, 'Мэдэгдэл хүлээн авахгүй болгосон');
        }
        Audit::log($actorId, 'EMPLOYEE_FLAGS_CHANGED', 'EMPLOYEE', $id, [
            'from' => ['assignable' => (bool) $before['assignable'], 'notificationsEnabled' => (bool) $before['notificationsEnabled']],
            'to' => ['assignable' => $assignable, 'notificationsEnabled' => $notificationsEnabled],
        ]);
    }
}
