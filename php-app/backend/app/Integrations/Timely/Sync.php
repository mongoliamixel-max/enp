<?php

declare(strict_types=1);

namespace App\Integrations\Timely;

use App\Auth\Activation;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\IntegrationLog;
use App\Support\Locks;
use App\Support\Settings;
use App\Work\Employees;

/**
 * Employee synchronisation — Timely is the source of truth for active staff
 * (port of src/server/timely/sync.ts). Safety rules:
 *   * a failed or incomplete fetch changes nothing about access;
 *   * a worker counts as gone only after N consecutive COMPLETE syncs;
 *   * if one sync would revoke more than max(3, 10%) accounts, all
 *     revocations are held back and administrators are alerted;
 *   * manually created employees are never touched by reconciliation.
 */
final class Sync
{
    public static function allowed(): array
    {
        if (Config::isMock()) {
            return ['ok' => true, 'message' => ''];
        }
        if (!Config::env()['employeeSyncEnabled']) {
            return ['ok' => false, 'message' => 'Ажилтны синк идэвхгүй байна (.env: TIMELY_EMPLOYEE_SYNC_ENABLED=true болгоно).'];
        }
        return ['ok' => true, 'message' => ''];
    }

    public static function run(?string $actorId, ?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $source = Config::isMock() ? 'MOCK' : 'TIMELY';
        $base = ['ok' => false, 'source' => $source, 'complete' => false, 'fetched' => 0, 'created' => 0, 'updated' => 0, 'missing' => 0, 'deactivated' => 0, 'held' => 0, 'invalid' => 0, 'message' => ''];
        $allowed = self::allowed();
        if (!$allowed['ok']) {
            return ['message' => $allowed['message']] + $base;
        }
        // Database lock: one sync at a time across web requests and cron (shared with the Node runner).
        $lock = Locks::acquire('employee-sync', 10 * 60_000, $now);
        if (!$lock) {
            return ['message' => 'Синк аль хэдийн явагдаж байна.'] + $base;
        }
        $runId = Db::insert('sync_runs', ['kind' => 'EMPLOYEES', 'source' => $source, 'triggeredById' => $actorId, 'startedAt' => Clock::db()]);
        try {
            try {
                $res = Service::employees();
                $workers = $res['workers'];
                $invalid = (int) $res['invalid'];
            } catch (\Throwable $e) {
                $message = $e instanceof TimelyError ? $e->getMessage() : 'Timely-с ажилтны жагсаалт авч чадсангүй.';
                Db::update('sync_runs', ['status' => 'FAILED', 'message' => $message, 'finishedAt' => Clock::db()], ['id' => $runId]);
                Settings::set('timely.lastApiErrorAt', Clock::iso($now));
                Settings::set('timely.lastApiError', mb_substr($message, 0, 300));
                IntegrationLog::write('TIMELY', 'employee-sync', 'ERROR', "Синк амжилтгүй, хандалтад өөрчлөлт ороогүй: $message");
                return ['message' => "$message Хандалтад ямар ч өөрчлөлт ороогүй."] + $base;
            }
            $unique = [];
            foreach ($workers as $w) {
                $unique[$w['workerId']] = $w;
            }
            $complete = $invalid === 0 && count($unique) > 0 && count($unique) === count($workers);
            $report = ['ok' => true, 'complete' => $complete, 'fetched' => count($unique), 'invalid' => $invalid] + $base;
            $ts = Clock::db($now);

            // Departments from divisions (link an existing manual department with the same name).
            $deptByDivision = [];
            foreach ($unique as $w) {
                $div = $w['division'];
                if (!$div || isset($deptByDivision[$div['id']])) {
                    continue;
                }
                $name = mb_substr($div['name'] ?: "Хэлтэс {$div['id']}", 0, 120);
                $dept = Db::one('SELECT id, name, timelyDivisionId FROM departments WHERE timelyDivisionId = ?', [$div['id']]);
                if (!$dept) {
                    $same = Db::one('SELECT id, timelyDivisionId FROM departments WHERE name = ?', [$name]);
                    if ($same && $same['timelyDivisionId'] === null) {
                        Db::update('departments', ['timelyDivisionId' => $div['id']], ['id' => $same['id']]);
                        $deptId = $same['id'];
                    } else {
                        $deptId = Db::insert('departments', [
                            'name' => $same ? "$name ({$div['id']})" : $name,
                            'code' => ($source === 'MOCK' ? 'MOCK' : 'TL') . "-DIV-{$div['id']}",
                            'timelyDivisionId' => $div['id'],
                            'createdAt' => $ts,
                        ]);
                    }
                } else {
                    $deptId = $dept['id'];
                    if ($dept['name'] !== $name && !Db::value('SELECT 1 FROM departments WHERE name = ?', [$name])) {
                        Db::update('departments', ['name' => $name], ['id' => $dept['id']]);
                    }
                }
                $deptByDivision[$div['id']] = $deptId;
            }

            $employeeRole = Db::value("SELECT id FROM roles WHERE code = 'EMPLOYEE'");
            foreach ($unique as $w) {
                $key = (string) $w['workerId'];
                $fullName = trim(implode(' ', array_filter([$w['lastName'], $w['firstName']]))) ?: "Ажилтан {$w['workerId']}";
                $phone = Activation::normalizePhone($w['phone']);
                $data = [
                    'firstName' => $w['firstName'],
                    'lastName' => $w['lastName'],
                    'fullName' => mb_substr($fullName, 0, 120),
                    'position' => $w['position'] !== null ? mb_substr($w['position'], 0, 120) : null,
                    'departmentId' => $w['division'] ? ($deptByDivision[$w['division']['id']] ?? null) : null,
                    'phone' => $phone,
                    'timelyStatusLabel' => $w['employmentStatus'] !== null ? mb_substr($w['employmentStatus'], 0, 60) : null,
                    'timelyLastSeenAt' => $ts,
                    'timelyMissingCount' => 0,
                    'timelySyncedAt' => $ts,
                ];
                $emp = Db::one('SELECT id, dataSource FROM employees WHERE timelyEmployeeId = ?', [$key]);
                if (!$emp && $phone) {
                    // Link an existing manual record only when exactly one real (non-test) record has this phone.
                    $matches = Db::all("SELECT id, dataSource FROM employees WHERE phone = ? AND timelyEmployeeId IS NULL AND isTestParticipant = 0 AND dataSource NOT IN ('MOCK','TEST')", [$phone]);
                    if (count($matches) === 1) {
                        $emp = $matches[0];
                    }
                }
                if ($emp) {
                    Db::update('employees', $data + ['timelyEmployeeId' => $key, 'dataSource' => $emp['dataSource'] === 'MANUAL' ? 'TIMELY' : $emp['dataSource']], ['id' => $emp['id']], true);
                    $report['updated']++;
                } else {
                    $id = Db::insert('employees', $data + [
                        'timelyEmployeeId' => $key,
                        'employeeCode' => ($source === 'MOCK' ? 'MOCK' : 'TL') . "-{$w['workerId']}",
                        'dataSource' => $source,
                        'isTestParticipant' => $source === 'MOCK' ? 1 : 0,
                        'createdAt' => $ts,
                        'updatedAt' => $ts,
                    ]);
                    if ($employeeRole) {
                        Db::insert('employee_roles', ['employeeId' => $id, 'roleId' => $employeeRole, 'createdAt' => $ts], false);
                    }
                    $report['created']++; // pending activation: no password until an admin issues a code
                }
            }

            // Reconciliation — only on a complete, successful list.
            if ($complete) {
                $s = Settings::all();
                $threshold = Settings::int($s['sync.missingThreshold'], 2, 1, 10);
                $linked = Db::all('SELECT id, timelyEmployeeId, timelyMissingCount FROM employees WHERE dataSource = ? AND isActive = 1 AND timelyEmployeeId IS NOT NULL', [$source]);
                $missing = array_values(array_filter($linked, fn ($e) => !isset($unique[(int) $e['timelyEmployeeId']])));
                $report['missing'] = count($missing);
                foreach ($missing as $e) {
                    Db::run('UPDATE employees SET timelyMissingCount = timelyMissingCount + 1, updatedAt = ? WHERE id = ?', [Clock::db(), $e['id']]);
                }
                $due = array_values(array_filter($missing, fn ($e) => (int) $e['timelyMissingCount'] + 1 >= $threshold));
                $guard = max(3, (int) ceil(count($linked) * 0.1));
                if ($due && $s['sync.autoDeactivate'] === 'true') {
                    if (count($due) > $guard) {
                        $report['held'] = count($due);
                        IntegrationLog::write('TIMELY', 'employee-sync', 'WARN', count($due) . ' ажилтан Timely-д байхгүй болсон боловч нэг дор олон тул хандалтыг автоматаар хаасангүй. Админ шалгана уу.');
                    } else {
                        foreach ($due as $e) {
                            Employees::deactivate($e['id'], null, 'TIMELY_MISSING');
                            $report['deactivated']++;
                        }
                    }
                } else {
                    $report['held'] = count($due);
                }
            }

            $report['message'] = $complete
                ? "Синк амжилттай: {$report['fetched']} ажилтан ({$report['created']} шинэ, {$report['updated']} шинэчилсэн)."
                : "Синк дутуу ($invalid буруу бичлэг эсвэл хоосон жагсаалт): мэдээллийг шинэчилсэн боловч хандалт цуцлаагүй.";
            Db::update('sync_runs', [
                'status' => $complete ? 'SUCCESS' : 'PARTIAL', 'complete' => $complete ? 1 : 0, 'fetched' => $report['fetched'],
                'created' => $report['created'], 'updated' => $report['updated'], 'missing' => $report['missing'],
                'deactivated' => $report['deactivated'], 'held' => $report['held'], 'invalid' => $invalid,
                'message' => $report['message'], 'finishedAt' => Clock::db(),
            ], ['id' => $runId]);
            if ($complete) {
                Settings::set('timely.lastSyncAt', Clock::iso($now));
            }
            Audit::log($actorId, 'EMPLOYEE_SYNC', 'SYNC_RUN', $runId, ['source' => $source, 'complete' => $complete, 'fetched' => $report['fetched'], 'created' => $report['created'], 'deactivated' => $report['deactivated'], 'held' => $report['held']]);
            return $report;
        } catch (\Throwable $e) {
            Db::update('sync_runs', ['status' => 'FAILED', 'message' => 'Дотоод алдаа', 'finishedAt' => Clock::db()], ['id' => $runId]);
            throw $e;
        } finally {
            try {
                Locks::release($lock);
            } catch (\Throwable) {
            }
        }
    }

    /** Automatic sync is due (admin switch on, env allows it, interval elapsed since the last attempt). */
    public static function autoDue(?\DateTimeImmutable $now = null): bool
    {
        $now ??= Clock::now();
        $s = Settings::all();
        if ($s['sync.autoEnabled'] !== 'true' || !self::allowed()['ok']) {
            return false;
        }
        $minutes = Settings::int($s['sync.intervalMinutes'], 15, 5, 7 * 24 * 60);
        $last = Db::value("SELECT startedAt FROM sync_runs WHERE kind = 'EMPLOYEES' ORDER BY startedAt DESC LIMIT 1");
        return !$last || Clock::fromDb($last) <= $now->modify("-$minutes minutes");
    }
}
