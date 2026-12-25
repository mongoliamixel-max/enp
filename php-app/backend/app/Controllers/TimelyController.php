<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Actor;
use App\Automation\Attendance;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Integrations\Timely\Client;
use App\Integrations\Timely\Config;
use App\Integrations\Timely\Service;
use App\Integrations\Timely\Sync;
use App\Integrations\Timely\SyncPreview;
use App\Integrations\Timely\TimelyError;
use App\Notifications\Dispatcher;
use App\Notifications\Outbox;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Settings;
use App\Work\Directory;

/**
 * Management → Timely (src/app/management/timely/page.tsx and the Timely part
 * of actions/admin.ts). Uses ONLY the documented Timely OpenAPI endpoints;
 * nothing here creates, approves or changes anything in Timely except
 * POST /notifications through the outbox.
 */
final class TimelyController
{
    private const TIME_RE = '/^([01]\d|2[0-3]):([0-5]\d)$/';
    private const RULE_KEYS = ['ATTENDANCE_CHECK_IN', 'ATTENDANCE_CHECK_OUT', 'TIMELY_REQUEST_NEW'];

    private static function actor(Request $req): Actor
    {
        return $req->attrs['actor'];
    }

    public static function page(Request $req): Response
    {
        $me = self::actor($req);
        $now = Clock::now();
        $env = Config::env();
        $hasKey = $env['apiKey'] !== '';
        unset($env['apiKey']); // never sent to the browser
        $mock = Config::isMock();
        $s = Settings::all();
        $nonWorking = Settings::jsonList($s['attendance.nonWorkingDates']);
        $rules = [];
        foreach (self::RULE_KEYS as $k) {
            $r = Db::one('SELECT * FROM automation_rules WHERE `key` = ?', [$k]);
            if (!$r) {
                continue;
            }
            $attendance = $k !== 'TIMELY_REQUEST_NEW';
            $blocker = $attendance ? Attendance::preconditions(['enabled' => true] + $r, true) : null;
            $next = $attendance && $r['enabled'] && $env['automationEnabled'] ? Attendance::nextRun($r, $now, $nonWorking) : null;
            $rules[] = [
                'key' => $k, 'enabled' => (bool) $r['enabled'], 'attendance' => $attendance,
                'blockers' => $attendance ? ($blocker ? [$blocker] : []) : Service::REQUEST_AUTOMATION_GAPS,
                'firstTime' => $r['firstTime'] ?? '', 'secondTime' => $r['secondTime'] ?? '',
                'weekdays' => Attendance::parseWeekdays($r['weekdays']),
                'scope' => in_array($r['scope'], ['ALL', 'DEPARTMENTS', 'EMPLOYEES'], true) ? $r['scope'] : 'ALL',
                'departmentIds' => Settings::jsonList($r['departmentIds']), 'employeeIds' => Settings::jsonList($r['employeeIds']),
                'title1' => $r['title1'], 'body1' => $r['body1'], 'title2' => $r['title2'] ?? '', 'body2' => $r['body2'] ?? '',
                'lastRunAt' => Clock::isoFromDb($r['lastRunAt']), 'lastStatus' => $r['lastRunStatus'], 'lastRunSummary' => $r['lastRunSummary'],
                'nextRun' => $next ? Clock::iso($next) : null,
            ];
        }
        $lastSync = Db::one("SELECT status, message, startedAt FROM sync_runs WHERE kind = 'EMPLOYEES' ORDER BY startedAt DESC LIMIT 1");
        return Response::json([
            'today' => Clock::ubDay($now),
            'env' => $env + ['hasKey' => $hasKey, 'keySource' => 'env'],
            'mock' => $mock,
            'settings' => Settings::publicView($s),
            'scopes' => Service::grantedScopes(),
            'checked' => Service::scopesCurrent($s) || $mock,
            'live' => Service::notificationsLive(),
            'allow' => Settings::allowlist(),
            'testLimit' => Settings::NOTIFY_TEST_LIMIT,
            'requiredScopes' => Service::REQUIRED_SCOPES,
            'optionalScopes' => Service::OPTIONAL_SCOPES,
            'allScopes' => Service::allScopes(),
            'scopePurpose' => Service::SCOPE_PURPOSE,
            'rules' => $rules,
            'departments' => Db::all('SELECT id, name FROM departments ORDER BY name ASC'),
            'people' => Directory::pickerPeople($me, 'notify'),
            'automationPeople' => Directory::pickerPeople($me, 'automation'),
            'lastSync' => $lastSync ? ['status' => $lastSync['status'], 'message' => $lastSync['message'], 'startedAt' => Clock::isoFromDb($lastSync['startedAt'])] : null,
            'syncOk' => Sync::allowed(),
        ]);
    }

    public static function test(Request $req): Response
    {
        $r = Service::testConnection();
        Audit::log(self::actor($req)->id, 'TIMELY_CONNECTION_TEST', 'INTEGRATION', 'TIMELY', ['ok' => $r['ok'], 'mode' => $r['mode'] ?? null, 'scopes' => $r['scopes'] ?? []]);
        if (!$r['ok']) {
            throw new HttpError($r['message']);
        }
        return Response::ok(!empty($r['companyName']) ? "{$r['message']} ({$r['companyName']})" : $r['message']);
    }

    public static function sync(Request $req): Response
    {
        @set_time_limit(300);
        $r = Sync::run(self::actor($req)->id);
        if (!$r['ok']) {
            throw new HttpError($r['message']);
        }
        $extra = implode(', ', array_filter([
            !empty($r['deactivated']) ? "{$r['deactivated']} хандалт хаасан" : '',
            !empty($r['held']) ? "{$r['held']} хандалтыг шалгахаар үлдээсэн" : '',
        ]));
        return Response::ok($extra !== '' ? "{$r['message']} $extra." : $r['message']);
    }

    /** Read-only comparison (nothing is changed). */
    public static function syncPreview(Request $req): Response
    {
        try {
            $preview = SyncPreview::run();
        } catch (\Throwable $e) {
            error_log('[sync-preview] ' . \App\Support\Redact::text($e->getMessage()));
            throw new HttpError('Шалгах үед алдаа гарлаа. Дахин оролдоно уу.');
        }
        Audit::log(self::actor($req)->id, 'EMPLOYEE_SYNC_PREVIEW', 'INTEGRATION', 'TIMELY', ['ok' => $preview['ok'], 'fetched' => $preview['fetched'], 'invalid' => $preview['invalid']]);
        if (!$preview['ok']) {
            throw new HttpError($preview['message']);
        }
        return Response::json(['preview' => $preview], 200, $preview['message']);
    }

    public static function attendanceSummary(Request $req): Response
    {
        if (Config::mode() !== 'live') {
            throw new HttpError('Timely-ийн бодит холболт шаардлагатай.');
        }
        $from = $req->str('dateFrom', 10);
        $to = $req->str('dateTo', 10);
        $value = trim($req->str('identifier', 40));
        $byId = $req->str('lookup') === 'workerId';
        if ($byId && !preg_match('/^\d+$/', $value)) {
            throw new HttpError('Timely ажилтны дугаарыг шалгана уу.');
        }
        try {
            $r = Client::attendanceSummary($byId ? ['workerId' => (int) $value] : ['phone' => $value], $from, $to);
        } catch (TimelyError $e) {
            if ($e->kind === 'scope') {
                throw new HttpError('Timely түлхүүрт attendance:read эрх шаардлагатай.');
            }
            if ($e->kind === 'not_found') {
                throw new HttpError('Ажилтан олдсонгүй.');
            }
            throw new HttpError($e->httpStatus === null ? $e->getMessage() : 'Ирцийн товчоо авч чадсангүй. Дугаар, огноо болон холболтоо шалгана уу.');
        }
        Audit::log(self::actor($req)->id, 'TIMELY_ATTENDANCE_SUMMARY', 'INTEGRATION', 'TIMELY', ['from' => $from, 'to' => $to]);
        $name = implode(' · ', array_filter([$r['workerName'] ?? null, $r['division'] ?? null, $r['position'] ?? null]));
        $msg = implode(' · ', array_filter([
            $name, "$from – $to",
            "Ажилласан {$r['workedDays']} өдөр, {$r['workedHours']} цаг",
            "Ажиллавал зохих {$r['supposedWorkDays']} өдөр, {$r['supposedWorkHours']} цаг",
            "Сарын ажлын өдөр {$r['supposedWorkDaysOfMonth']}",
        ], fn ($x) => $x !== '' && $x !== null));
        return Response::ok($msg);
    }

    public static function checkAttendance(Request $req): Response
    {
        $r = Service::checkAttendanceAccess();
        Audit::log(self::actor($req)->id, 'TIMELY_ATTENDANCE_CHECK', 'INTEGRATION', 'TIMELY', ['ok' => $r['ok']]);
        if (!$r['ok']) {
            throw new HttpError($r['message']);
        }
        return Response::ok($r['message']);
    }

    public static function syncSettings(Request $req): Response
    {
        $a = self::actor($req);
        Settings::set('sync.autoEnabled', $req->boolField('autoEnabled') ? 'true' : 'false', $a->id);
        Settings::set('sync.autoDeactivate', $req->boolField('autoDeactivate') ? 'true' : 'false', $a->id);
        Settings::set('sync.intervalMinutes', (string) Settings::int($req->str('intervalMinutes'), 15, 5, 10080), $a->id);
        Settings::set('sync.missingThreshold', (string) Settings::int($req->str('missingThreshold'), 2, 1, 10), $a->id);
        Audit::log($a->id, 'SETTINGS_CHANGED', 'SETTINGS', 'sync');
        return Response::ok('Синкийн тохиргоог хадгаллаа.');
    }

    public static function activate(Request $req): Response
    {
        $a = self::actor($req);
        if (mb_strtoupper(trim($req->str('confirm', 40))) !== 'ИДЭВХЖҮҮЛЭХ') {
            throw new HttpError('Баталгаажуулахын тулд ИДЭВХЖҮҮЛЭХ гэж бичнэ үү.');
        }
        $t = Config::env();
        if ($t['apiKey'] === '' || $t['mock']) {
            throw new HttpError('Жинхэнэ Timely API түлхүүр тохируулаагүй байна.');
        }
        if (!$t['notificationsEnabled']) {
            throw new HttpError('Сервер дээр TIMELY_NOTIFICATIONS_ENABLED=true биш байна.');
        }
        Settings::set('timely.notificationsActivated', 'true', $a->id);
        Audit::log($a->id, 'NOTIFICATIONS_ACTIVATED', 'INTEGRATION', 'TIMELY');
        return Response::ok('Жинхэнэ мэдэгдэл идэвхжлээ (туршилтын горимд зөвхөн сонгосон ажилтнуудад).');
    }

    public static function deactivate(Request $req): Response
    {
        $a = self::actor($req);
        Settings::set('timely.notificationsActivated', 'false', $a->id);
        Audit::log($a->id, 'NOTIFICATIONS_DEACTIVATED', 'INTEGRATION', 'TIMELY');
        return Response::ok('Жинхэнэ мэдэгдлийг зогсоолоо. Одоо зөвхөн бүртгэнэ.');
    }

    public static function testMode(Request $req): Response
    {
        $a = self::actor($req);
        $on = $req->str('mode') !== 'off';
        if (!$on && mb_strtoupper(trim($req->str('confirm', 40))) !== 'БҮГД') {
            throw new HttpError('Бүх ажилтанд илгээхийн тулд БҮГД гэж бичнэ үү.');
        }
        Settings::set('timely.notifyTestMode', $on ? 'true' : 'false', $a->id);
        Audit::log($a->id, $on ? 'NOTIFY_TEST_MODE_ON' : 'NOTIFY_TEST_MODE_OFF', 'INTEGRATION', 'TIMELY');
        return Response::ok($on ? 'Туршилтын горим асаалаа.' : 'Туршилтын горим унтарлаа: мэдэгдэл сонгосон бүх хүлээн авагчид очно.');
    }

    public static function allowlist(Request $req): Response
    {
        $a = self::actor($req);
        $chosen = $req->list('allow');
        if (count($chosen) > Settings::NOTIFY_TEST_LIMIT) {
            throw new HttpError('Туршилтад ' . Settings::NOTIFY_TEST_LIMIT . '-аас олон ажилтан сонгох боломжгүй.');
        }
        $valid = Directory::filterEligible($a, 'notify', $chosen);
        Settings::set('timely.notifyAllowlist', json_encode(array_values($valid)), $a->id);
        Audit::log($a->id, 'NOTIFY_ALLOWLIST_CHANGED', 'INTEGRATION', 'TIMELY', ['count' => count($valid)]);
        return Response::ok('Туршилтын жагсаалт: ' . count($valid) . ' ажилтан.');
    }

    /** A real test notification only to ONE explicitly selected, confirmed recipient. */
    public static function testNotification(Request $req): Response
    {
        $a = self::actor($req);
        $employeeId = Directory::filterEligible($a, 'notify', array_slice($req->list('employeeId'), 0, 1))[0] ?? null;
        if (!$employeeId) {
            throw new HttpError('Хүлээн авагчийг сонгоно уу (Timely-тэй холбогдсон идэвхтэй ажилтан).');
        }
        if (!$req->boolField('confirmTest')) {
            throw new HttpError('Сонгосон хүнд туршилтын мэдэгдэл илгээхийг баталгаажуулна уу.');
        }
        if (!Service::notificationsLive()) {
            throw new HttpError('Эхлээд бодит илгээлтийг идэвхжүүлнэ үү.');
        }
        if (Settings::get('timely.notifyTestMode') !== 'false' && !in_array($employeeId, Settings::allowlist(), true)) {
            throw new HttpError('Энэ ажилтныг туршилтын жагсаалтад нэмнэ үү.');
        }
        $key = "TEST:$employeeId:" . Clock::ms();
        Db::transaction(fn () => Outbox::enqueue([['event' => 'TEST', 'employeeId' => $employeeId, 'dedupeKey' => $key, 'source' => 'TEST', 'createdById' => $a->id]]));
        Audit::log($a->id, 'NOTIFICATION_TEST', 'EMPLOYEE', $employeeId);
        Dispatcher::run();
        $n = Db::one('SELECT status, statusNote FROM notifications WHERE dedupeKey = ?', [$key]);
        $extra = ($n['status'] ?? null) === 'SKIPPED' && !in_array($employeeId, Settings::allowlist(), true) ? ' Туршилтын жагсаалтад нэмнэ үү.' : '';
        if (($n['status'] ?? null) === 'FAILED') {
            throw new HttpError('Амжилтгүй: ' . ($n['statusNote'] ?? ''));
        }
        return Response::ok('Үр дүн: ' . ($n['statusNote'] ?? $n['status'] ?? 'дараалалд') . ".$extra");
    }

    public static function resumeQueue(Request $req): Response
    {
        $a = self::actor($req);
        Settings::set('timely.notifyPausedUntil', '', $a->id);
        Settings::set('timely.notifyPauseReason', '', $a->id);
        Audit::log($a->id, 'NOTIFY_QUEUE_RESUMED', 'INTEGRATION', 'TIMELY');
        Dispatcher::run();
        return Response::ok('Мэдэгдлийн дарааллыг үргэлжлүүллээ.');
    }

    public static function retryNotification(Request $req): Response
    {
        if (!Outbox::retry($req->params['id'], self::actor($req)->id)) {
            throw new HttpError('Энэ мэдэгдлийг дахин илгээх боломжгүй.');
        }
        Dispatcher::run();
        return Response::ok('Дахин илгээхээр дараалалд орууллаа.');
    }

    public static function retryBatch(Request $req): Response
    {
        $a = self::actor($req);
        $failed = array_column(Db::all("SELECT id FROM notifications WHERE batchId = ? AND status = 'FAILED' AND retryable = 1 LIMIT 1000", [$req->params['id']]), 'id');
        $n = 0;
        foreach ($failed as $id) {
            if (Outbox::retry($id, $a->id)) {
                $n++;
            }
        }
        if (!$n) {
            throw new HttpError('Дахин илгээх боломжтой мэдэгдэл алга.');
        }
        Dispatcher::run();
        return Response::ok("$n мэдэгдлийг дахин дараалалд орууллаа.");
    }

    // ------------------------------------------------------------------ automation rules

    public static function saveRule(Request $req): Response
    {
        $a = self::actor($req);
        $key = $req->params['key'];
        if (!in_array($key, self::RULE_KEYS, true) || !Db::value('SELECT 1 FROM automation_rules WHERE `key` = ?', [$key])) {
            throw new HttpError('Тохиргоо олдсонгүй.');
        }
        $enabled = $req->boolField('enabled');
        if ($key === 'TIMELY_REQUEST_NEW' && $enabled) {
            throw new HttpError('Timely OpenAPI хүсэлтийн жагсаалт, батлах хүнийг өгдөггүй тул энэ автоматжуулалтыг асаах боломжгүй.');
        }
        $first = $req->str('firstTime', 5);
        $second = $req->str('secondTime', 5);
        $isAttendance = $key !== 'TIMELY_REQUEST_NEW';
        if ($isAttendance) {
            if (!preg_match(self::TIME_RE, $first)) {
                throw new HttpError('Эхний сануулгын цагийг ЦЦ:ММ хэлбэрээр оруулна уу.');
            }
            if ($second !== '' && !preg_match(self::TIME_RE, $second)) {
                throw new HttpError('Давтан сануулгын цагийг ЦЦ:ММ хэлбэрээр оруулна уу.');
            }
            if ($second !== '' && $second <= $first) {
                throw new HttpError('Давтан сануулга эхнийхээсээ хойш байх ёстой.');
            }
        }
        $days = array_values(array_unique(array_filter(array_map(fn ($d) => preg_match('/^\d+$/', $d) ? (int) $d : -1, $req->list('weekdays')), fn ($n) => $n >= 0 && $n <= 6)));
        sort($days);
        $weekdays = implode(',', $days);
        if ($isAttendance && $weekdays === '') {
            throw new HttpError('Дор хаяж нэг ажлын өдөр сонгоно уу.');
        }
        $scope = in_array($req->str('scope'), ['ALL', 'DEPARTMENTS', 'EMPLOYEES'], true) ? $req->str('scope') : 'ALL';
        $deptIn = $req->list('departments');
        $deptIds = $deptIn ? array_column(Db::all('SELECT id FROM departments WHERE id IN (' . Db::in($deptIn) . ')', $deptIn), 'id') : [];
        $empIds = Directory::filterEligible($a, 'automation', $req->list('employees'));
        if ($scope === 'DEPARTMENTS' && !$deptIds) {
            throw new HttpError('Хэлтэс сонгоно уу.');
        }
        if ($scope === 'EMPLOYEES' && !$empIds) {
            throw new HttpError('Ажилтан сонгоно уу.');
        }
        $text = function (string $k, int $max, bool $required) use ($req): ?string {
            $v = trim($req->str($k, 5000));
            if ($required && $v === '') {
                throw new HttpError('Мэдэгдлийн гарчиг, текстийг бөглөнө үү.');
            }
            if (mb_strlen($v) > $max) {
                throw new HttpError("Текст $max тэмдэгтээс ихгүй байна.");
            }
            return $v !== '' ? $v : null;
        };
        Db::update('automation_rules', [
            'enabled' => $enabled ? 1 : 0,
            'firstTime' => $isAttendance ? $first : null,
            'secondTime' => $isAttendance ? ($second !== '' ? $second : null) : null,
            'weekdays' => $weekdays !== '' ? $weekdays : '1,2,3,4,5',
            'scope' => $scope,
            'departmentIds' => json_encode(array_values($deptIds)),
            'employeeIds' => json_encode(array_values($empIds)),
            'title1' => $text('title1', 255, true), 'body1' => $text('body1', 2000, true),
            'title2' => $text('title2', 255, false), 'body2' => $text('body2', 2000, false),
            'updatedById' => $a->id,
        ], ['key' => $key], true);
        Audit::log($a->id, $enabled ? 'AUTOMATION_SAVED_ENABLED' : 'AUTOMATION_SAVED_DISABLED', 'AUTOMATION', $key, ['scope' => $scope, 'weekdays' => $weekdays, 'firstTime' => $first, 'secondTime' => $second]);
        return Response::ok($enabled ? 'Хадгаллаа. Автоматжуулалт идэвхтэй.' : 'Хадгаллаа. Автоматжуулалт идэвхгүй.');
    }

    /** Read-only preview: which employees WOULD get stage N right now (no writes, nothing sent). */
    public static function previewRule(Request $req): Response
    {
        $key = $req->params['key'];
        if (!in_array($key, Attendance::RULES, true)) {
            throw new HttpError('Энэ автоматжуулалтыг урьдчилан шалгах боломжгүй.');
        }
        $stage = $req->str('stage') === '2' ? 2 : 1;
        $r = Attendance::run($key, Clock::now(), ['dryRun' => true, 'forceStage' => $stage, 'ignoreEnabled' => true]);
        if ($r['status'] === 'SKIPPED') {
            throw new HttpError('Шалгах боломжгүй: ' . ($r['reason'] ?? ''));
        }
        $reasons = implode(', ', array_map(fn ($k, $v) => (Attendance::SKIP_LABELS[$k] ?? $k) . ": $v", array_keys($r['skipped']), $r['skipped']));
        $head = "Урьдчилсан шалгалт ($stage-р сануулга, одоо): {$r['candidates']} ажилтан шалгасан, {$r['reminded']} хүнд илгээгдэх байсан.";
        if ($r['status'] === 'ERROR') {
            throw new HttpError("$head Timely алдаа: " . ($r['reason'] ?? ''));
        }
        return Response::ok($reasons !== '' ? "$head Алгассан — $reasons." : $head);
    }
}
