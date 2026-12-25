<?php

declare(strict_types=1);

namespace App\Integrations\Timely;

use App\Auth\Activation;
use App\Support\Db;
use App\Support\Settings;

/**
 * "Timely-тэй тулгаж шалгах": READ-ONLY comparison of the Timely employee list
 * with local employees (port of src/server/timely/sync-preview.ts). Nothing is
 * written; no worker IDs or phone numbers are returned.
 */
final class SyncPreview
{
    private const LIST_LIMIT = 25;

    private static function empty(string $source, string $message): array
    {
        return [
            'ok' => false, 'message' => $message, 'source' => $source, 'fetched' => 0, 'invalid' => 0, 'duplicates' => 0,
            'fieldIssues' => [], 'unknownFields' => [], 'matchesDocs' => false,
            'create' => ['count' => 0, 'rows' => []], 'link' => ['count' => 0, 'rows' => []],
            'update' => ['count' => 0, 'fields' => ['name' => 0, 'position' => 0, 'department' => 0, 'phone' => 0, 'status' => 0]],
            'unchanged' => 0, 'missing' => ['count' => 0, 'rows' => []], 'newDepartments' => [],
            'localOnly' => ['count' => 0, 'test' => 0, 'manual' => 0, 'rows' => []], 'requireTimely' => true,
        ];
    }

    private static function fullNameOf(array $w): string
    {
        return trim(implode(' ', array_filter([$w['lastName'], $w['firstName']]))) ?: 'Нэргүй ажилтан';
    }

    public static function run(): array
    {
        $source = Config::isMock() ? 'MOCK' : 'TIMELY';
        $allowed = Sync::allowed();
        if (!$allowed['ok']) {
            return self::empty($source, $allowed['message']);
        }
        try {
            $res = Service::employees();
        } catch (\Throwable $e) {
            return self::empty($source, $e instanceof TimelyError ? $e->getMessage() : 'Timely-с ажилтны жагсаалт авч чадсангүй.');
        }
        $unique = [];
        foreach ($res['workers'] as $w) {
            $unique[$w['workerId']] = $w;
        }
        $fieldIssues = [];
        foreach ($res['fieldIssues'] ?? [] as $field => $count) {
            $fieldIssues[] = ['field' => (string) $field, 'count' => $count];
        }
        usort($fieldIssues, fn ($a, $b) => $b['count'] <=> $a['count']);

        $locals = Db::all(
            "SELECT e.id, e.fullName, e.position, e.phone, e.timelyEmployeeId, e.timelyStatusLabel, e.isActive, e.isTestParticipant, e.dataSource,
                    d.name AS deptName, d.timelyDivisionId,
                    EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = e.id AND r.code = 'SYSTEM_ADMIN') AS isAdmin
             FROM employees e LEFT JOIN departments d ON d.id = e.departmentId",
        );
        $departments = Db::all('SELECT name, timelyDivisionId FROM departments');
        $byWorker = [];
        foreach ($locals as $l) {
            if ($l['timelyEmployeeId']) {
                $byWorker[(int) $l['timelyEmployeeId']] = $l;
            }
        }
        $divisionIds = array_flip(array_map('intval', array_filter(array_column($departments, 'timelyDivisionId'), fn ($x) => $x !== null)));
        $deptNames = array_flip(array_column($departments, 'name'));

        $out = self::empty($source, '');
        $out['ok'] = true;
        $out['fetched'] = count($unique);
        $out['invalid'] = $res['invalid'];
        $out['duplicates'] = count($res['workers']) - count($unique);
        $out['fieldIssues'] = $fieldIssues;
        $out['unknownFields'] = $res['unknownFields'] ?? [];
        $out['matchesDocs'] = $res['invalid'] === 0 && !$fieldIssues;
        $out['requireTimely'] = Settings::get('employees.requireTimely') !== 'false';

        $newDepts = [];
        foreach ($unique as $w) {
            if ($w['division'] && !isset($divisionIds[$w['division']['id']])) {
                $name = $w['division']['name'] ?: "Хэлтэс {$w['division']['id']}";
                if (!isset($deptNames[$name])) {
                    $newDepts[$name] = true;
                }
            }
            $name = self::fullNameOf($w);
            $local = $byWorker[$w['workerId']] ?? null;
            if ($local) {
                $diff = [
                    'name' => $local['fullName'] !== mb_substr($name, 0, 120),
                    'position' => ($local['position'] ?? null) !== ($w['position'] !== null ? mb_substr($w['position'], 0, 120) : null),
                    'department' => ($local['timelyDivisionId'] !== null ? (int) $local['timelyDivisionId'] : null) !== ($w['division']['id'] ?? null),
                    'phone' => ($local['phone'] ?? null) !== Activation::normalizePhone($w['phone']),
                    'status' => ($local['timelyStatusLabel'] ?? null) !== ($w['employmentStatus'] !== null ? mb_substr($w['employmentStatus'], 0, 60) : null),
                ];
                foreach ($diff as $k => $changed) {
                    if ($changed) {
                        $out['update']['fields'][$k]++;
                    }
                }
                if (in_array(true, $diff, true)) {
                    $out['update']['count']++;
                } else {
                    $out['unchanged']++;
                }
                continue;
            }
            // Same rule as the sync (link candidate), applied to the loaded rows.
            $phone = Activation::normalizePhone($w['phone']);
            $candidates = $phone ? array_values(array_filter($locals, fn ($l) => $l['phone'] === $phone && $l['timelyEmployeeId'] === null && !$l['isTestParticipant'] && !in_array($l['dataSource'], ['MOCK', 'TEST'], true))) : [];
            if (count($candidates) === 1) {
                $out['link']['count']++;
                if (count($out['link']['rows']) < self::LIST_LIMIT) {
                    $out['link']['rows'][] = ['local' => $candidates[0]['fullName'], 'timely' => $name];
                }
            } else {
                $out['create']['count']++;
                if (count($out['create']['rows']) < self::LIST_LIMIT) {
                    $out['create']['rows'][] = ['name' => $name, 'department' => $w['division']['name'] ?? null, 'position' => $w['position']];
                }
            }
        }
        $nd = array_keys($newDepts);
        $coll = class_exists(\Collator::class) ? new \Collator('mn') : null;
        usort($nd, fn ($a, $b) => $coll ? $coll->compare($a, $b) : strcmp($a, $b));
        $out['newDepartments'] = array_slice($nd, 0, self::LIST_LIMIT);

        foreach ($locals as $l) {
            if (!$l['timelyEmployeeId'] || !$l['isActive'] || isset($unique[(int) $l['timelyEmployeeId']])) {
                continue;
            }
            if ($source === 'TIMELY' && $l['dataSource'] === 'MOCK') {
                continue;
            }
            $out['missing']['count']++;
            if (count($out['missing']['rows']) < self::LIST_LIMIT) {
                $out['missing']['rows'][] = ['name' => $l['fullName'], 'department' => $l['deptName'], 'position' => $l['position']];
            }
        }

        $linkedNames = array_flip(array_column($out['link']['rows'], 'local'));
        foreach ($locals as $l) {
            if ($l['timelyEmployeeId'] || !$l['isActive'] || isset($linkedNames[$l['fullName']])) {
                continue;
            }
            $kind = ($l['isTestParticipant'] || in_array($l['dataSource'], ['MOCK', 'TEST'], true)) ? 'TEST' : 'MANUAL';
            $out['localOnly']['count']++;
            $out['localOnly'][$kind === 'TEST' ? 'test' : 'manual']++;
            if (count($out['localOnly']['rows']) < self::LIST_LIMIT) {
                $out['localOnly']['rows'][] = ['name' => $l['fullName'], 'department' => $l['deptName'], 'position' => $l['position'], 'kind' => $kind, 'admin' => (bool) $l['isAdmin']];
            }
        }

        $docs = $out['matchesDocs'] ? 'Хариу баримт бичигтэй таарч байна.' : "Хариуны {$out['invalid']} бичлэг баримт бичигтэй таарахгүй байна.";
        $out['message'] = "$docs Timely-д {$out['fetched']} ажилтан: {$out['create']['count']} шинээр нэмэгдэнэ, {$out['link']['count']} одоо байгаа бүртгэлтэй холбогдоно, {$out['update']['count']} шинэчлэгдэнэ.";
        return $out;
    }
}
