<?php

declare(strict_types=1);

namespace App\Work;

use App\Auth\Access;
use App\Auth\Actor;
use App\Integrations\Timely\Config as TimelyConfig;
use App\Support\Db;
use App\Support\Env;
use App\Support\Settings;

/**
 * Who may be SELECTED in employee pickers (src/server/directory.ts). Enforced
 * when the list is built and again on every submit.
 * Purposes: assign | notify | manager | automation | push.
 */
final class Directory
{
    /**
     * WHERE clause (alias e) + params for a purpose, or null when the actor
     * may not use it at all.
     *
     * @return array{0:string,1:list<mixed>}|null
     */
    public static function eligibleWhere(Actor $actor, string $purpose): ?array
    {
        $s = Settings::all();
        $where = ["e.isActive = 1", "e.employmentStatus = 'ACTIVE'", "e.accessSuspended = 0"];
        $params = [];
        // Mock mode (no Timely key): the labelled mock employees are the only Timely data.
        if (!Env::showTestAccounts() && !TimelyConfig::isMock()) {
            $where[] = 'e.isTestParticipant = 0';
            $where[] = "e.dataSource NOT IN ('MOCK','TEST')";
        }
        $requireTimely = $s['employees.requireTimely'] !== 'false';
        switch ($purpose) {
            case 'assign':
                $scope = Access::managedEmployeeIds($actor);
                if (!$scope) {
                    return null;
                }
                if ($requireTimely) {
                    $where[] = 'e.timelyEmployeeId IS NOT NULL';
                }
                $where[] = 'e.assignable = 1';
                $where[] = 'e.id IN (' . Db::in($scope) . ')';
                array_push($params, ...$scope);
                break;
            case 'notify':
            case 'automation':
                if (!$actor->isAdmin()) {
                    return null;
                }
                if ($requireTimely) {
                    $where[] = 'e.timelyEmployeeId IS NOT NULL';
                }
                $where[] = 'e.notificationsEnabled = 1';
                break;
            case 'push':
                // Mixel itself delivers: a Timely link is not required.
                if (!$actor->isAdmin()) {
                    return null;
                }
                $where[] = 'e.notificationsEnabled = 1';
                break;
            case 'manager':
                if (!$actor->isAdmin()) {
                    return null;
                }
                $where[] = "EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = e.id AND r.code = 'MANAGER')";
                break;
            default:
                return null;
        }
        return [implode(' AND ', $where), $params];
    }

    /** @return list<array<string,mixed>> */
    public static function pickerPeople(Actor $actor, string $purpose): array
    {
        $w = self::eligibleWhere($actor, $purpose);
        if (!$w) {
            return [];
        }
        $withPhone = $purpose === 'notify' || $purpose === 'push';
        $rows = Db::all(
            "SELECT e.id, e.fullName, e.phone, e.position, e.departmentId, d.name AS department
             FROM employees e LEFT JOIN departments d ON d.id = e.departmentId
             WHERE {$w[0]} ORDER BY e.fullName ASC LIMIT 2000",
            $w[1],
        );
        return array_map(function ($r) use ($withPhone) {
            $p = ['id' => $r['id'], 'name' => $r['fullName']];
            if ($withPhone) {
                $p['phone'] = $r['phone'];
            }
            return $p + ['department' => $r['department'], 'departmentId' => $r['departmentId'], 'position' => $r['position']];
        }, $rows);
    }

    /** Keep only the ids the actor may select for this purpose. @return list<string> */
    public static function filterEligible(Actor $actor, string $purpose, array $ids): array
    {
        $unique = [];
        foreach ($ids as $x) {
            if (is_string($x) && $x !== '' && strlen($x) <= 64) {
                $unique[$x] = true;
            }
        }
        $unique = array_keys($unique);
        if (!$unique) {
            return [];
        }
        $w = self::eligibleWhere($actor, $purpose);
        if (!$w) {
            return [];
        }
        $ok = array_flip(array_column(Db::all("SELECT e.id FROM employees e WHERE {$w[0]} AND e.id IN (" . Db::in($unique) . ')', [...$w[1], ...$unique]), 'id'));
        return array_values(array_filter($unique, fn ($id) => isset($ok[$id])));
    }

    /** Departments that appear in a picker list. */
    public static function departmentsOf(array $people): array
    {
        $map = [];
        foreach ($people as $p) {
            if (!empty($p['departmentId']) && !empty($p['department'])) {
                $map[$p['departmentId']] = $p['department'];
            }
        }
        $out = [];
        foreach ($map as $id => $name) {
            $out[] = ['id' => $id, 'name' => $name];
        }
        $coll = class_exists(\Collator::class) ? new \Collator('mn') : null;
        usort($out, fn ($a, $b) => $coll ? $coll->compare($a['name'], $b['name']) : strcmp($a['name'], $b['name']));
        return $out;
    }
}
