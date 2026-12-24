<?php

declare(strict_types=1);

namespace App\Auth;

use App\Support\Db;

/** Who may touch what (src/server/access.ts). Every endpoint checks; UI hiding is never the only guard. */
final class Access
{
    /** Active, not deactivated, activated (has a password) employees only. */
    public static function loadActor(string $employeeId): ?Actor
    {
        $e = Db::one('SELECT id, fullName, firstName, lastName, departmentId, isActive, employmentStatus, passwordHash, mustChangePassword FROM employees WHERE id = ?', [$employeeId]);
        if (!$e || !$e['isActive'] || $e['employmentStatus'] !== 'ACTIVE' || !$e['passwordHash']) {
            return null;
        }
        $roles = array_column(Db::all('SELECT r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = ?', [$employeeId]), 'code');
        return new Actor(
            $e['id'],
            $e['fullName'],
            $e['firstName'],
            $e['lastName'],
            array_values(array_filter($roles, fn ($r) => in_array($r, Actor::ROLE_CODES, true))),
            $e['departmentId'],
            (bool) $e['mustChangePassword'],
        );
    }

    /**
     * Employees a manager may assign work to and decide requests for: active
     * employees in the manager's scoped departments, their direct reports, and
     * themselves. Non-managers get an empty set.
     *
     * @return list<string>
     */
    public static function managedEmployeeIds(Actor $actor): array
    {
        if (!$actor->isManager()) {
            return [];
        }
        $rows = Db::all(
            "SELECT e.id FROM employees e
             WHERE e.isActive = 1 AND e.employmentStatus = 'ACTIVE'
               AND (e.departmentId IN (SELECT departmentId FROM manager_scopes WHERE employeeId = ?) OR e.managerId = ? OR e.id = ?)",
            [$actor->id, $actor->id, $actor->id],
        );
        return array_column($rows, 'id');
    }
}
