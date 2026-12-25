<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Actor;
use App\Btgt\Analytics;
use App\Btgt\BodyTooLarge;
use App\Btgt\BtgtError;
use App\Btgt\Classify;
use App\Btgt\Client;
use App\Btgt\Config;
use App\Btgt\Explorer;
use App\Btgt\Export;
use App\Btgt\HttpError as BtgtHttpError;
use App\Btgt\LoginError;
use App\Btgt\Parse;
use App\Btgt\ParseError;
use App\Btgt\Sync;
use App\Btgt\SyncError;
use App\Btgt\Urls;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Security\RateLimiter;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\IntegrationLog;
use App\Support\Locks;
use App\Support\Settings;
use App\Support\Uuid;

/**
 * BTGT sales analytics (src/app/actions/btgt.ts, btgt-explorer.ts,
 * api/management/sales-analytics/*, and the data of the sales-analytics
 * pages). Every btgt.* permission maps to SYSTEM_ADMIN (permissions.ts), so
 * all routes are admin-only. Read-only towards BTGT: no unauthorised writes.
 * Messages never contain upstream responses, cookies or passwords.
 */
final class BtgtController
{
    private const DAY_RE = '/^\d{4}-\d{2}-\d{2}$/';
    private const TABS = ['overview', 'live', 'products', 'channels', 'reps', 'customers', 'invoices', 'sync', 'settings'];

    private static function actor(Request $req): Actor
    {
        return $req->attrs['actor'];
    }

    private static function iso(?string $v): ?string
    {
        return Clock::isoFromDb($v);
    }

    private static function friendly(\Throwable $e): string
    {
        return $e instanceof BtgtError ? $e->getMessage() : 'BTGT-тэй холбогдоход алдаа гарлаа.';
    }

    private static function upsertConnection(array $data): void
    {
        $data['updatedAt'] = Clock::db();
        if (Db::value("SELECT id FROM btgt_connection WHERE id = 'default'")) {
            Db::update('btgt_connection', $data, ['id' => 'default']);
        } else {
            Db::insert('btgt_connection', ['id' => 'default', 'status' => 'DISCONNECTED'] + $data);
        }
    }

    /** Public view of btgt_connection (never sessionData). */
    private static function connection(): ?array
    {
        $c = Db::one("SELECT status, lastLoginAt, lastCheckAt, lastError, lastSyncAt, syncedThrough, sessionExpiresAt, updatedAt FROM btgt_connection WHERE id = 'default'");
        if (!$c) {
            return null;
        }
        foreach (['lastLoginAt', 'lastCheckAt', 'lastSyncAt', 'sessionExpiresAt', 'updatedAt'] as $k) {
            $c[$k] = self::iso($c[$k]);
        }
        return $c;
    }

    // ------------------------------------------------------------ connection

    private static function connect(Request $req, string $kind): Response
    {
        $actorId = self::actor($req)->id;
        $env = Config::env();
        $missing = Config::missing($env);
        if ($missing) {
            throw new HttpError('Серверийн орчны хувьсагч дутуу: ' . implode(', ', $missing));
        }
        if ($kind === 'RECONNECT') {
            Client::clearSession('DISCONNECTED');
        }
        // TEST does not keep the session; CONNECT/RECONNECT store it encrypted.
        $client = new Client($env, null, $kind !== 'TEST');
        $started = microtime(true);
        $op = strtolower($kind);
        try {
            $client->login();
            $today = Clock::ubDay(Clock::now());
            $rows = Parse::shipmentList($client->shipmentList($today, $today), $env);
            self::upsertConnection(['lastCheckAt' => Clock::db(), 'lastError' => null]);
            IntegrationLog::write('BTGT', $op, 'INFO', 'Холболт амжилттай', null, (int) round((microtime(true) - $started) * 1000));
            Audit::log($actorId, "BTGT_$kind", 'INTEGRATION', 'BTGT', ['ok' => true, 'shipmentsToday' => count($rows)]);
            $persisted = $kind !== 'TEST' && strlen($env['sessionKey']) >= 16;
            return Response::ok(($kind === 'TEST' ? 'Холболт амжилттай' : 'BTGT-тэй холбогдлоо') . '. Өнөөдрийн ачилт: ' . count($rows) . '.'
                . ($kind !== 'TEST' && !$persisted ? ' (BTGT_SESSION_ENCRYPTION_KEY байхгүй тул сесс хадгалагдахгүй — таталт бүрт дахин нэвтэрнэ.)' : ''));
        } catch (\Throwable $e) {
            $msg = self::friendly($e);
            $data = ['lastCheckAt' => Clock::db(), 'lastError' => mb_substr($msg, 0, 500)];
            if ($kind !== 'TEST') {
                $data += ['status' => 'ERROR', 'sessionData' => null];
            }
            self::upsertConnection($data);
            IntegrationLog::write('BTGT', $op, 'ERROR', $msg, $e instanceof BtgtHttpError ? $e->status : null, (int) round((microtime(true) - $started) * 1000));
            Audit::log($actorId, "BTGT_$kind", 'INTEGRATION', 'BTGT', ['ok' => false]);
            throw new HttpError($msg);
        }
    }

    public static function test(Request $req): Response
    {
        return self::connect($req, 'TEST');
    }

    public static function connectAction(Request $req): Response
    {
        return self::connect($req, 'CONNECT');
    }

    public static function reconnect(Request $req): Response
    {
        return self::connect($req, 'RECONNECT');
    }

    public static function disconnect(Request $req): Response
    {
        Client::clearSession('DISCONNECTED');
        Audit::log(self::actor($req)->id, 'BTGT_DISCONNECT', 'INTEGRATION', 'BTGT');
        return Response::ok('BTGT холболтыг салгалаа. Автомат таталт унтарсан.');
    }

    public static function saveSettings(Request $req): Response
    {
        $a = self::actor($req);
        $auto = $req->str('autoEnabled') === 'on';
        $mode = $req->str('classificationMode');
        if (!Classify::isMode($mode)) {
            throw new HttpError('Ангиллын горим буруу.');
        }
        Settings::set('btgt.autoEnabled', $auto ? 'true' : 'false', $a->id);
        Settings::set('btgt.intervalMinutes', (string) Settings::int($req->str('intervalMinutes'), 60, 15, 1440), $a->id);
        Settings::set('btgt.overlapDays', (string) Settings::int($req->str('overlapDays'), 2, 0, 7), $a->id);
        Settings::set('btgt.classificationMode', $mode, $a->id);
        Audit::log($a->id, 'BTGT_SETTINGS', 'SETTING', 'btgt', ['auto' => $auto, 'mode' => $mode]);
        return Response::ok('Тохиргоог хадгаллаа.');
    }

    // ------------------------------------------------------------ sync jobs

    public static function startSync(Request $req): Response
    {
        $a = self::actor($req);
        try {
            $job = Sync::create($req->str('from'), $req->str('to'), 'MANUAL', $a->id);
        } catch (SyncError $e) {
            throw new HttpError($e->getMessage());
        }
        Audit::log($a->id, 'BTGT_SYNC_CREATE', 'BTGT_SYNC', $job['id'], ['from' => $job['dateFrom'], 'to' => $job['dateTo']]);
        return Response::ok('Таталтыг дараалалд орууллаа. Сервер автоматаар үргэлжлүүлнэ.');
    }

    public static function cancelSync(Request $req): Response
    {
        $a = self::actor($req);
        $id = $req->str('jobId', 64);
        // A running batch sees the flag and stops; otherwise cancel directly.
        Db::run("UPDATE btgt_sync_jobs SET cancelRequested = 1, updatedAt = ? WHERE id = ? AND status IN ('PENDING', 'RUNNING')", [Clock::db(), $id]);
        try {
            Sync::cancel($id);
        } catch (SyncError $e) {
            throw new HttpError($e->getMessage());
        }
        Audit::log($a->id, 'BTGT_SYNC_CANCEL', 'BTGT_SYNC', $id);
        return Response::ok('Таталтыг цуцаллаа.');
    }

    public static function retrySync(Request $req): Response
    {
        $a = self::actor($req);
        $id = $req->str('jobId', 64);
        try {
            $n = Sync::retryFailed($id);
        } catch (SyncError $e) {
            throw new HttpError($e->getMessage());
        }
        Audit::log($a->id, 'BTGT_SYNC_RETRY', 'BTGT_SYNC', $id, ['tasks' => $n]);
        return Response::ok("$n алдаатай ажлыг дахин дараалалд орууллаа.");
    }

    /** Read-only progress for polling. */
    public static function jobProgress(Request $req): Response
    {
        $id = (string) ($req->params['id'] ?? '');
        return Response::json(strlen($id) <= 64 ? Sync::progress($id) : null);
    }

    // ------------------------------------------------------------ sales organisation

    private static function cleanName(string $v, int $max = 120): string
    {
        return mb_substr(trim((string) preg_replace('/\s+/u', ' ', $v)), 0, $max);
    }

    public static function createChannel(Request $req): Response
    {
        $a = self::actor($req);
        $name = self::cleanName($req->str('name'));
        if (mb_strlen($name) < 2) {
            throw new HttpError('Сувгийн нэрийг оруулна уу.');
        }
        try {
            $id = Db::insert('btgt_sales_channels', ['name' => $name, 'code' => 'C-' . strtoupper(base_convert((string) Clock::ms(), 10, 36)), 'sortOrder' => 100, 'isSystem' => 0, 'createdAt' => Clock::db()]);
        } catch (\Throwable $e) {
            if (Db::isUniqueViolation($e)) {
                throw new HttpError('Ийм нэртэй суваг бий.');
            }
            throw $e;
        }
        Audit::log($a->id, 'BTGT_CHANNEL_CREATE', 'BTGT_CHANNEL', $id, ['name' => $name]);
        return Response::ok('Суваг нэмлээ.');
    }

    public static function renameChannel(Request $req): Response
    {
        $a = self::actor($req);
        $id = $req->str('id', 64);
        $name = self::cleanName($req->str('name'));
        if (mb_strlen($name) < 2) {
            throw new HttpError('Сувгийн нэрийг оруулна уу.');
        }
        if (!Db::value('SELECT id FROM btgt_sales_channels WHERE id = ?', [$id])) {
            throw HttpError::notFound('Суваг олдсонгүй.');
        }
        try {
            Db::update('btgt_sales_channels', ['name' => $name], ['id' => $id]);
        } catch (\Throwable $e) {
            if (Db::isUniqueViolation($e)) {
                throw new HttpError('Ийм нэртэй суваг бий.');
            }
            throw $e;
        }
        Audit::log($a->id, 'BTGT_CHANNEL_RENAME', 'BTGT_CHANNEL', $id, ['name' => $name]);
        return Response::ok('Хадгаллаа.');
    }

    public static function deleteChannel(Request $req): Response
    {
        $a = self::actor($req);
        $id = $req->str('id', 64);
        $c = Db::one('SELECT id, name, isSystem FROM btgt_sales_channels WHERE id = ?', [$id]);
        if (!$c) {
            throw new HttpError('Суваг олдсонгүй.');
        }
        if ($c['isSystem']) {
            throw new HttpError('«Ангилаагүй» сувгийг устгах боломжгүй.');
        }
        $used = (int) Db::value('SELECT (SELECT COUNT(*) FROM btgt_employee_assignments WHERE channelId = ?) + (SELECT COUNT(*) FROM btgt_customer_assignments WHERE channelId = ?)', [$id, $id]);
        if ($used) {
            throw new HttpError('Хуваарилалттай сувгийг устгахгүй. Эхлээд хуваарилалтуудыг өөрчилнө үү.');
        }
        Db::run('DELETE FROM btgt_sales_channels WHERE id = ?', [$id]);
        Audit::log($a->id, 'BTGT_CHANNEL_DELETE', 'BTGT_CHANNEL', $id, ['name' => $c['name']]);
        return Response::ok('Сувгийг устгалаа.');
    }

    public static function createDepartment(Request $req): Response
    {
        $a = self::actor($req);
        $name = self::cleanName($req->str('name'));
        if (mb_strlen($name) < 2) {
            throw new HttpError('Хэлтсийн нэрийг оруулна уу.');
        }
        try {
            $id = Db::insert('btgt_sales_departments', ['name' => $name, 'isActive' => 1, 'createdAt' => Clock::db()]);
        } catch (\Throwable $e) {
            if (Db::isUniqueViolation($e)) {
                throw new HttpError('Ийм нэртэй хэлтэс бий.');
            }
            throw $e;
        }
        Audit::log($a->id, 'BTGT_DEPARTMENT_CREATE', 'BTGT_DEPARTMENT', $id, ['name' => $name]);
        return Response::ok('Хэлтэс нэмлээ.');
    }

    public static function toggleDepartment(Request $req): Response
    {
        $a = self::actor($req);
        $id = $req->str('id', 64);
        $d = Db::one('SELECT id, isActive FROM btgt_sales_departments WHERE id = ?', [$id]);
        if (!$d) {
            throw new HttpError('Хэлтэс олдсонгүй.');
        }
        $active = (bool) $d['isActive'];
        Db::update('btgt_sales_departments', ['isActive' => $active ? 0 : 1], ['id' => $id]);
        Audit::log($a->id, 'BTGT_DEPARTMENT_TOGGLE', 'BTGT_DEPARTMENT', $id, ['isActive' => !$active]);
        return Response::ok($active ? 'Хэлтсийг идэвхгүй болголоо.' : 'Хэлтсийг идэвхжүүллээ.');
    }

    /** @return array{0:string,1:?string} */
    private static function period(Request $req): array
    {
        $start = $req->str('startDate');
        $end = $req->str('endDate') ?: null;
        if (!preg_match(self::DAY_RE, $start)) {
            throw new HttpError('Эхлэх огноог оруулна уу.');
        }
        if ($end !== null && (!preg_match(self::DAY_RE, $end) || $end < $start)) {
            throw new HttpError('Дуусах огноо эхлэх огнооноос өмнө байна.');
        }
        return [$start, $end];
    }

    /**
     * A new period closes the previous OPEN period of the same person/customer
     * the day before it starts. Later periods must be removed first.
     */
    private static function closePrevious(string $kind, string $entityId, string $startDate): void
    {
        [$table, $col] = $kind === 'employee' ? ['btgt_employee_assignments', 'btgtEmployeeId'] : ['btgt_customer_assignments', 'customerId'];
        $rows = Db::all("SELECT id, startDate, endDate FROM $table WHERE $col = ?", [$entityId]);
        foreach ($rows as $r) {
            if ($r['startDate'] >= $startDate) {
                throw new HttpError('Энэ огноо буюу түүнээс хойш эхэлсэн хуваарилалт бий. Эхлээд түүнийг устгана уу.');
            }
        }
        $before = Clock::addDays($startDate, -1);
        foreach ($rows as $r) {
            if (!$r['endDate'] || $r['endDate'] >= $startDate) {
                Db::update($table, ['endDate' => $before], ['id' => $r['id']]);
            }
        }
    }

    public static function assignEmployees(Request $req): Response
    {
        $a = self::actor($req);
        $ids = array_slice(array_values(array_filter($req->list('btgtEmployeeId'))), 0, 200);
        $channelId = $req->str('channelId', 64) ?: null;
        $departmentId = $req->str('departmentId', 64) ?: null;
        if (!$ids) {
            throw new HttpError('Худалдааны төлөөлөгч сонгоно уу.');
        }
        if (!$channelId && !$departmentId) {
            throw new HttpError('Суваг эсвэл хэлтэс сонгоно уу.');
        }
        [$start, $end] = self::period($req);
        if ($channelId && !Db::value('SELECT id FROM btgt_sales_channels WHERE id = ?', [$channelId])) {
            throw new HttpError('Суваг олдсонгүй.');
        }
        if ($departmentId && !Db::value('SELECT id FROM btgt_sales_departments WHERE id = ?', [$departmentId])) {
            throw new HttpError('Хэлтэс олдсонгүй.');
        }
        if ((int) Db::value('SELECT COUNT(*) FROM btgt_employees WHERE id IN (' . Db::in($ids) . ')', $ids) !== count(array_unique($ids))) {
            throw new HttpError('Сонгосон хүн олдсонгүй.');
        }
        foreach ($ids as $id) {
            self::closePrevious('employee', $id, $start);
            Db::insert('btgt_employee_assignments', ['btgtEmployeeId' => $id, 'channelId' => $channelId, 'departmentId' => $departmentId, 'startDate' => $start, 'endDate' => $end, 'createdById' => $a->id, 'createdAt' => Clock::db()]);
            Classify::reclassify(['btgtEmployeeId' => $id]);
        }
        Audit::log($a->id, 'BTGT_EMPLOYEE_ASSIGN', 'BTGT_EMPLOYEE', count($ids) === 1 ? $ids[0] : null, ['count' => count($ids), 'channelId' => $channelId, 'departmentId' => $departmentId, 'startDate' => $start, 'endDate' => $end]);
        return Response::ok(count($ids) . ' төлөөлөгчийг хуваариллаа.');
    }

    public static function deleteEmployeeAssignment(Request $req): Response
    {
        $a = self::actor($req);
        $row = Db::one('SELECT * FROM btgt_employee_assignments WHERE id = ?', [$req->str('id', 64)]);
        if (!$row) {
            throw new HttpError('Хуваарилалт олдсонгүй.');
        }
        Db::run('DELETE FROM btgt_employee_assignments WHERE id = ?', [$row['id']]);
        Classify::reclassify(['btgtEmployeeId' => $row['btgtEmployeeId']]);
        Audit::log($a->id, 'BTGT_EMPLOYEE_UNASSIGN', 'BTGT_EMPLOYEE', $row['btgtEmployeeId'], ['startDate' => $row['startDate'], 'endDate' => $row['endDate']]);
        return Response::ok('Хуваарилалтыг устгалаа.');
    }

    /** Link a BTGT person to an internal employee (verified by the administrator) or remove the link. */
    public static function mapEmployee(Request $req): Response
    {
        $a = self::actor($req);
        $id = $req->str('btgtEmployeeId', 64);
        $employeeId = $req->str('employeeId', 64) ?: null;
        if ($employeeId && !Db::value('SELECT id FROM employees WHERE id = ?', [$employeeId])) {
            throw new HttpError('Ажилтан олдсонгүй.');
        }
        if (!Db::update('btgt_employees', ['employeeId' => $employeeId], ['id' => $id], true) && !Db::value('SELECT id FROM btgt_employees WHERE id = ?', [$id])) {
            throw HttpError::notFound();
        }
        Audit::log($a->id, 'BTGT_EMPLOYEE_MAP', 'BTGT_EMPLOYEE', $id, ['employeeId' => $employeeId]);
        return Response::ok($employeeId ? 'Ажилтантай холболоо.' : 'Холбоосыг арилгалаа.');
    }

    public static function assignCustomers(Request $req): Response
    {
        $a = self::actor($req);
        $ids = array_slice(array_values(array_filter($req->list('customerId'))), 0, 500);
        $channelId = $req->str('channelId', 64);
        if (!$ids) {
            throw new HttpError('Харилцагч сонгоно уу.');
        }
        if (!$channelId || !Db::value('SELECT id FROM btgt_sales_channels WHERE id = ?', [$channelId])) {
            throw new HttpError('Суваг сонгоно уу.');
        }
        [$start, $end] = self::period($req);
        if ((int) Db::value('SELECT COUNT(*) FROM btgt_customers WHERE id IN (' . Db::in($ids) . ')', $ids) !== count(array_unique($ids))) {
            throw new HttpError('Сонгосон харилцагч олдсонгүй.');
        }
        foreach ($ids as $id) {
            self::closePrevious('customer', $id, $start);
            Db::insert('btgt_customer_assignments', ['customerId' => $id, 'channelId' => $channelId, 'startDate' => $start, 'endDate' => $end, 'createdById' => $a->id, 'createdAt' => Clock::db()]);
            Classify::reclassify(['customerId' => $id]);
        }
        Audit::log($a->id, 'BTGT_CUSTOMER_ASSIGN', 'BTGT_CUSTOMER', count($ids) === 1 ? $ids[0] : null, ['count' => count($ids), 'channelId' => $channelId, 'startDate' => $start, 'endDate' => $end]);
        return Response::ok(count($ids) . ' харилцагчийг хуваариллаа.');
    }

    public static function deleteCustomerAssignment(Request $req): Response
    {
        $a = self::actor($req);
        $row = Db::one('SELECT * FROM btgt_customer_assignments WHERE id = ?', [$req->str('id', 64)]);
        if (!$row) {
            throw new HttpError('Хуваарилалт олдсонгүй.');
        }
        Db::run('DELETE FROM btgt_customer_assignments WHERE id = ?', [$row['id']]);
        Classify::reclassify(['customerId' => $row['customerId']]);
        Audit::log($a->id, 'BTGT_CUSTOMER_UNASSIGN', 'BTGT_CUSTOMER', $row['customerId'], ['startDate' => $row['startDate'], 'endDate' => $row['endDate']]);
        return Response::ok('Хуваарилалтыг устгалаа.');
    }

    public static function setBrand(Request $req): Response
    {
        $a = self::actor($req);
        $id = $req->str('productId', 64);
        $brand = self::cleanName($req->str('brand')) ?: null;
        if (!Db::value('SELECT id FROM btgt_products WHERE id = ?', [$id])) {
            throw HttpError::notFound();
        }
        Db::update('btgt_products', ['brand' => $brand], ['id' => $id], true);
        Audit::log($a->id, 'BTGT_PRODUCT_BRAND', 'BTGT_PRODUCT', $id, ['brand' => $brand]);
        return Response::ok('Брэндийг хадгаллаа.');
    }

    public static function authorizeLiveExport(Request $req): Response
    {
        $a = self::actor($req);
        $j = $req->json();
        $from = (string) ($j['from'] ?? '');
        $to = (string) ($j['to'] ?? '');
        $count = $j['count'] ?? null;
        if (!preg_match(self::DAY_RE, $from) || !preg_match(self::DAY_RE, $to) || !is_int($count) || $count < 1) {
            return Response::json(['ok' => false]);
        }
        if (!RateLimiter::hit('btgt-export:' . $a->id, 10, 60_000)) {
            return Response::json(['ok' => false]);
        }
        Audit::log($a->id, 'BTGT_EXPORT', 'REPORT', 'live-orders', ['from' => $from, 'to' => $to, 'count' => $count]);
        return Response::json(['ok' => true]);
    }

    // ------------------------------------------------------------ live GPS orders (raw JSON, as the route handler)

    private static function raw(array $data, int $status = 200): Response
    {
        $r = new Response($status, (string) json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        $r->headers['Content-Type'] = 'application/json; charset=utf-8';
        return $r;
    }

    public static function liveOrders(Request $req): Response
    {
        $user = self::actor($req);
        $from = (string) ($req->query('from') ?? '');
        $to = (string) ($req->query('to') ?? '');
        if ($err = Sync::validateRange($from, $to)) {
            return self::raw(['message' => $err], 400);
        }
        if (!RateLimiter::hit('gps-list:' . $user->id, 20, 60_000)) {
            return self::raw(['message' => 'Түр хүлээгээд дахин уншина уу.'], 429);
        }
        if (Db::value("SELECT status FROM btgt_connection WHERE id = 'default'") !== 'CONNECTED') {
            return self::raw(['message' => 'Тохиргоо хэсгээс BTGT холболтоо шалгана уу.'], 409);
        }
        try {
            $rows = (new Client())->customerOrders($from, $to);
            return self::raw(['rows' => $rows, 'from' => $from, 'to' => $to, 'at' => Clock::iso(Clock::now())]);
        } catch (\Throwable $e) {
            if ($e instanceof BodyTooLarge || ($e instanceof BtgtHttpError && $e->status === 413)) {
                return self::raw(['message' => 'GPS.mn-ийн нэг удаагийн хариу хэт том байна.'], 413);
            }
            $known = $e instanceof ParseError || $e instanceof LoginError || $e instanceof BtgtHttpError;
            return self::raw(['message' => $known ? $e->getMessage() : 'GPS.mn-ээс жагсаалтыг уншиж чадсангүй. Холболтоо шалгана уу.'], 502);
        }
    }

    // ------------------------------------------------------------ Excel export

    public static function export(Request $req): Response
    {
        $actor = self::actor($req);
        if (!RateLimiter::hit('btgt-export:' . $actor->id, 10, 60_000)) {
            return self::raw(['message' => 'Хэт олон татаж авалт. Түр хүлээнэ үү.'], 429);
        }
        $type = (string) ($req->query('type') ?? '');
        if (!Export::isType($type)) {
            return self::raw(['message' => 'Тайлангийн төрөл буруу.'], 400);
        }
        $f = Analytics::parseFilters($req->query, Settings::get('btgt.classificationMode'));
        $measure = $req->query('measure') === 'amount' ? 'amount' : 'qty';
        Audit::log($actor->id, 'BTGT_EXPORT', 'REPORT', $type, array_filter(['from' => $f['from'], 'to' => $f['to'], 'mode' => $f['mode'], 'measure' => $type === 'matrix' ? $measure : null], fn ($v) => $v !== null));
        @set_time_limit(300);
        $file = Export::toFile($type, $f, $measure);
        $name = Export::TYPES[$type] . ' ' . $f['from'] . '_' . $f['to'] . '.xlsx';
        $r = new Response(200);
        $r->headers['Content-Type'] = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        $r->headers['Content-Disposition'] = "attachment; filename=\"sales-$type.xlsx\"; filename*=UTF-8''" . rawurlencode($name);
        $r->headers['Content-Length'] = (string) filesize($file);
        $r->headers['Cache-Control'] = 'no-store';
        $r->stream = function () use ($file) {
            readfile($file);
            @unlink($file);
        };
        return $r;
    }

    // ------------------------------------------------------------ feasibility explorer

    private static function requireConnected(): ?string
    {
        $missing = Config::missing();
        if ($missing) {
            return 'Серверийн орчны хувьсагч дутуу: ' . implode(', ', $missing);
        }
        return Db::value("SELECT status FROM btgt_connection WHERE id = 'default'") === 'CONNECTED' ? null : 'Эхлээд Борлуулалтын шинжилгээ → Тохиргоо хэсгээс BTGT-тэй холбогдоно уу.';
    }

    public static function study(Request $req): Response
    {
        $actor = self::actor($req);
        if (!RateLimiter::hit('btgt-study:' . $actor->id, 3, 600_000)) {
            throw new HttpError('Судалгааг 10 минутад 3-аас олон удаа ажиллуулахгүй. Түр хүлээнэ үү.');
        }
        if ($problem = self::requireConnected()) {
            throw new HttpError($problem);
        }
        @set_time_limit(300);
        $result = Locks::with('btgt-study', 10 * 60_000, function () use ($actor) {
            $started = microtime(true);
            try {
                $env = Config::env();
                $discovery = Explorer::runDiscovery(new Client($env), $env);
            } catch (\Throwable $e) {
                throw new HttpError($e instanceof BtgtError ? $e->getMessage() : 'BTGT-ээс уншиж чадсангүй. Холболтоо шалгана уу.');
            }
            $report = Explorer::buildReport($discovery);
            $okPages = count(array_filter($discovery['pages'], fn ($p) => $p['status'] === 'ok'));
            IntegrationLog::write('BTGT', 'feasibility-study', 'INFO', "Судалгаа: $okPages/" . count($discovery['pages']) . ' хуудас, ' . count($discovery['forms']) . ' форм', null, (int) round((microtime(true) - $started) * 1000));
            Audit::log($actor->id, 'BTGT_FEASIBILITY_STUDY', 'INTEGRATION', 'BTGT', ['pages' => count($discovery['pages']), 'okPages' => $okPages, 'forms' => count($discovery['forms']), 'requests' => $discovery['requests']]);
            return ['discovery' => $discovery, 'report' => $report];
        });
        if ($result === null) {
            throw new HttpError('Өөр судалгаа явагдаж байна.');
        }
        return Response::json($result);
    }

    public static function preview(Request $req): Response
    {
        $actor = self::actor($req);
        if (!RateLimiter::hit('btgt-preview:' . $actor->id, 20, 60_000)) {
            return Response::json(['ok' => false, 'message' => 'Түр хүлээгээд дахин уншина уу.']);
        }
        $j = $req->json();
        $mod = (string) ($j['module'] ?? '');
        if (!array_key_exists($mod, Explorer::MAX_DAYS)) {
            return Response::json(['ok' => false, 'message' => 'Модуль буруу.']);
        }
        if ($problem = self::requireConnected()) {
            return Response::json(['ok' => false, 'message' => $problem]);
        }
        $from = $to = $path = '';
        if ($mod === 'shipments' || $mod === 'customer-orders') {
            $from = (string) ($j['from'] ?? '');
            $to = (string) ($j['to'] ?? '');
            if ($err = Sync::validateRange($from, $to)) {
                return Response::json(['ok' => false, 'message' => $err]);
            }
            $days = (strtotime($to . 'T00:00:00Z') - strtotime($from . 'T00:00:00Z')) / 86400 + 1;
            if ($days > Explorer::MAX_DAYS[$mod]) {
                return Response::json(['ok' => false, 'message' => 'Судалгааны үед хамгийн ихдээ ' . Explorer::MAX_DAYS[$mod] . ' хоног сонгоно.']);
            }
        } else {
            // Only a path the verified pages produced; re-validated by the URL guard.
            $path = Urls::toStoredPath((string) ($j['path'] ?? '')) ?? '';
            $re = $mod === 'shipment-orders' ? '#/shopclosedorderlist/#i' : '#/vieworder/#i';
            if ($path === '' || !preg_match($re, $path)) {
                return Response::json(['ok' => false, 'message' => 'Зөвшөөрөгдсөн унших хаяг биш.']);
            }
        }
        try {
            $result = Explorer::preview(new Client(), $mod, $from, $to, $path);
        } catch (\Throwable $e) {
            return Response::json(['ok' => false, 'message' => $e instanceof BtgtError ? $e->getMessage() : 'BTGT-ээс уншиж чадсангүй. Холболтоо шалгана уу.']);
        }
        Audit::log($actor->id, 'BTGT_FEASIBILITY_PREVIEW', 'INTEGRATION', 'BTGT', ['module' => $mod, 'rows' => $result['total']]);
        return Response::json($result);
    }

    // ------------------------------------------------------------ page data (sales-analytics/page.tsx)

    private static function pageNum(Request $req, string $name = 'page'): int
    {
        return max(1, min(10_000, (int) ($req->query($name) ?? '1') ?: 1));
    }

    private static function syncData(): array
    {
        $active = Db::value("SELECT id FROM btgt_sync_jobs WHERE status IN ('PENDING', 'RUNNING') ORDER BY createdAt ASC LIMIT 1");
        $jobs = array_map(function ($j) {
            foreach (['createdAt', 'startedAt', 'finishedAt', 'updatedAt'] as $k) {
                $j[$k] = self::iso($j[$k]);
            }
            foreach (['shipmentsTotal', 'shipmentsDone', 'ordersFound', 'ordersDone', 'ordersFailed', 'requests'] as $k) {
                $j[$k] = (int) $j[$k];
            }
            $j['cancelRequested'] = (bool) $j['cancelRequested'];
            return $j;
        }, Db::all('SELECT id, mode, status, stage, dateFrom, dateTo, shipmentsTotal, shipmentsDone, ordersFound, ordersDone, ordersFailed, requests, cancelRequested, lastError, createdAt, startedAt, finishedAt, updatedAt FROM btgt_sync_jobs ORDER BY createdAt DESC LIMIT 15'));
        return ['conn' => self::connection(), 'progress' => $active ? Sync::progress((string) $active) : null, 'jobs' => $jobs];
    }

    private static function settingsData(Request $req): array
    {
        $env = Config::env();
        $today = Clock::ubDay(Clock::now());
        $cq = mb_substr(trim((string) ($req->query('cq') ?? '')), 0, 80);
        $cfilter = $req->query('cfilter') === 'all' ? 'all' : 'unclassified';
        $cpage = max(1, (int) ($req->query('page') ?? '1') ?: 1);
        $CPAGE = 50;
        $s = Settings::all();
        $channels = array_map(fn ($c) => ['id' => $c['id'], 'code' => $c['code'], 'name' => $c['name'], 'sortOrder' => (int) $c['sortOrder'], 'isSystem' => (bool) $c['isSystem'],
            '_count' => ['employeeAssignments' => (int) $c['ea'], 'customerAssignments' => (int) $c['ca']]],
            Db::all('SELECT c.*, (SELECT COUNT(*) FROM btgt_employee_assignments a WHERE a.channelId = c.id) AS ea, (SELECT COUNT(*) FROM btgt_customer_assignments a WHERE a.channelId = c.id) AS ca FROM btgt_sales_channels c ORDER BY c.sortOrder ASC, c.name ASC'));
        $departments = array_map(fn ($d) => ['id' => $d['id'], 'name' => $d['name'], 'isActive' => (bool) $d['isActive'], '_count' => ['assignments' => (int) $d['n']]],
            Db::all('SELECT d.*, (SELECT COUNT(*) FROM btgt_employee_assignments a WHERE a.departmentId = d.id) AS n FROM btgt_sales_departments d ORDER BY d.name ASC'));
        $repRows = Db::all('SELECT e.id, e.name, e.employeeId, emp.fullName AS empName, (SELECT COUNT(*) FROM btgt_orders o WHERE o.orderTakerId = e.id) AS n
            FROM btgt_employees e LEFT JOIN employees emp ON emp.id = e.employeeId
            WHERE EXISTS (SELECT 1 FROM btgt_orders o WHERE o.orderTakerId = e.id) ORDER BY e.name ASC LIMIT 500');
        $repIds = array_column($repRows, 'id');
        $repAssign = [];
        if ($repIds) {
            foreach (Db::all('SELECT a.*, ch.name AS channelName, d.name AS departmentName FROM btgt_employee_assignments a LEFT JOIN btgt_sales_channels ch ON ch.id = a.channelId LEFT JOIN btgt_sales_departments d ON d.id = a.departmentId WHERE a.btgtEmployeeId IN (' . Db::in($repIds) . ') ORDER BY a.startDate DESC', $repIds) as $a) {
                $repAssign[$a['btgtEmployeeId']][] = ['id' => $a['id'], 'btgtEmployeeId' => $a['btgtEmployeeId'], 'channelId' => $a['channelId'], 'departmentId' => $a['departmentId'], 'startDate' => $a['startDate'], 'endDate' => $a['endDate'],
                    'createdAt' => self::iso($a['createdAt']), 'channel' => $a['channelId'] ? ['name' => $a['channelName']] : null, 'department' => $a['departmentId'] ? ['name' => $a['departmentName']] : null];
            }
        }
        $reps = array_map(fn ($r) => ['id' => $r['id'], 'name' => $r['name'], 'employeeId' => $r['employeeId'], 'employee' => $r['employeeId'] && $r['empName'] !== null ? ['id' => $r['employeeId'], 'fullName' => $r['empName']] : null,
            'assignments' => $repAssign[$r['id']] ?? [], '_count' => ['ordersTaken' => (int) $r['n']]], $repRows);
        $where = [];
        $params = [];
        if ($cq !== '') {
            $like = '%' . preg_replace('/[\\\\%_]/', '\\\\$0', $cq) . '%';
            $where[] = '(c.name LIKE ? OR c.code LIKE ?)';
            array_push($params, $like, $like);
        }
        if ($cfilter === 'unclassified') {
            $where[] = 'NOT EXISTS (SELECT 1 FROM btgt_customer_assignments a WHERE a.customerId = c.id AND a.startDate <= ? AND (a.endDate IS NULL OR a.endDate >= ?))';
            array_push($params, $today, $today);
        }
        $w = $where ? 'WHERE ' . implode(' AND ', $where) : '';
        $customerCount = (int) Db::value("SELECT COUNT(*) FROM btgt_customers c $w", $params);
        $custRows = Db::all("SELECT c.id, c.name, c.code, c.address, (SELECT COUNT(*) FROM btgt_orders o WHERE o.customerId = c.id) AS n FROM btgt_customers c $w ORDER BY c.name ASC LIMIT $CPAGE OFFSET " . (($cpage - 1) * $CPAGE), $params);
        $custIds = array_column($custRows, 'id');
        $custAssign = [];
        if ($custIds) {
            foreach (Db::all('SELECT a.*, ch.name AS channelName FROM btgt_customer_assignments a LEFT JOIN btgt_sales_channels ch ON ch.id = a.channelId WHERE a.customerId IN (' . Db::in($custIds) . ') ORDER BY a.startDate DESC', $custIds) as $a) {
                $custAssign[$a['customerId']][] = ['id' => $a['id'], 'customerId' => $a['customerId'], 'channelId' => $a['channelId'], 'startDate' => $a['startDate'], 'endDate' => $a['endDate'], 'createdAt' => self::iso($a['createdAt']), 'channel' => ['name' => $a['channelName']]];
            }
        }
        $customers = array_map(fn ($c) => ['id' => $c['id'], 'name' => $c['name'], 'code' => $c['code'], 'address' => $c['address'], 'assignments' => $custAssign[$c['id']] ?? [], '_count' => ['orders' => (int) $c['n']]], $custRows);
        $bu = parse_url($env['baseUrl']);
        return [
            'env' => [
                'origin' => is_array($bu) && isset($bu['scheme'], $bu['host']) ? $bu['scheme'] . '://' . $bu['host'] . (isset($bu['port']) ? ':' . $bu['port'] : '') : null,
                'hasUsername' => $env['username'] !== '',
                'hasPassword' => $env['password'] !== '',
                'manualForm' => $env['loginUrl'] !== '' || $env['usernameOverride'] || $env['passwordOverride'],
                'sessionKeyOk' => strlen($env['sessionKey']) >= 16,
            ],
            'missing' => Config::missing($env),
            'settings' => [
                'autoEnabled' => ($s['btgt.autoEnabled'] ?? '') === 'true',
                'intervalMinutes' => Settings::int((string) ($s['btgt.intervalMinutes'] ?? ''), 60, 15, 1440),
                'overlapDays' => Settings::int((string) ($s['btgt.overlapDays'] ?? ''), 2, 0, 7),
                'classificationMode' => Classify::isMode((string) ($s['btgt.classificationMode'] ?? '')) ? $s['btgt.classificationMode'] : 'AUTO',
            ],
            'conn' => self::connection(),
            'channels' => $channels,
            'departments' => $departments,
            'reps' => $reps,
            'employees' => Db::all('SELECT id, fullName, position FROM employees WHERE isActive = 1 AND isTestParticipant = 0 ORDER BY fullName ASC'),
            'customerCount' => $customerCount,
            'customers' => $customers,
            'cq' => $cq,
            'cfilter' => $cfilter,
            'cpage' => $cpage,
            'cpages' => max(1, (int) ceil($customerCount / $CPAGE)),
        ];
    }

    /** GET /api/management/sales-analytics?tab=…&filters — everything one tab renders. */
    public static function page(Request $req): Response
    {
        $raw = (string) ($req->query('tab') ?? '');
        $tab = in_array($raw, self::TABS, true) ? $raw : 'overview';
        $defaultMode = Settings::get('btgt.classificationMode');
        $f = Analytics::parseFilters($req->query, $defaultMode);
        $out = [
            'tab' => $tab,
            'filters' => $f,
            'today' => Clock::ubDay(Clock::now()),
            'lastSync' => Analytics::lastSyncInfo(),
            'modes' => array_map(fn ($m) => ['value' => $m, 'label' => Classify::MODE_LABELS[$m]], Classify::MODES),
            // btgt.view / sync / export / manage all map to SYSTEM_ADMIN (permissions.ts).
            'can' => ['view' => true, 'sync' => true, 'export' => true, 'manage' => true],
        ];
        $analytics = in_array($tab, ['overview', 'products', 'channels', 'reps', 'customers', 'invoices'], true);
        if ($analytics) {
            $out['options'] = Analytics::filterOptions();
        }
        $one = fn (string $k) => (string) ($req->query($k) ?? '');
        switch ($tab) {
            case 'overview':
                $unit = $one('unit') === 'month' ? 'month' : 'day';
                $out['data'] = ['unit' => $unit, 'summary' => Analytics::summary($f), 'trend' => Analytics::trend($f, $unit), 'channels' => Analytics::byChannel($f),
                    'products' => Analytics::productMatrix($f, 1, 'amount', 10), 'customers' => Analytics::byCustomer($f, 1, 'amount', 10), 'reps' => Analytics::byRep($f)];
                break;
            case 'products':
                $measure = $one('measure') === 'amount' ? 'amount' : 'qty';
                if ($f['productId']) {
                    $out['data'] = ['measure' => $measure, 'drill' => Analytics::productDrill($f, $f['productId'])];
                } else {
                    $sort = in_array($one('sort'), ['amount', 'qty', 'name', 'customers'], true) ? $one('sort') : 'amount';
                    $page = self::pageNum($req);
                    $out['data'] = ['measure' => $measure, 'sort' => $sort, 'page' => $page, 'matrix' => Analytics::productMatrix($f, $page, $sort)];
                }
                break;
            case 'channels':
                $out['data'] = ['rows' => Analytics::byChannel($f)];
                break;
            case 'reps':
                $out['data'] = ['rows' => Analytics::byRep($f)];
                break;
            case 'customers':
                if ($f['customerId']) {
                    $out['data'] = ['drill' => Analytics::customerDrill($f, $f['customerId'])];
                } else {
                    $sort = in_array($one('sort'), ['amount', 'qty', 'name', 'invoices'], true) ? $one('sort') : 'amount';
                    $page = self::pageNum($req);
                    $out['data'] = ['sort' => $sort, 'page' => $page, 'list' => Analytics::byCustomer($f, $page, $sort)];
                }
                break;
            case 'invoices':
                $page = self::pageNum($req);
                $out['data'] = ['page' => $page, 'list' => Analytics::invoiceList($f, $page)];
                break;
            case 'sync':
                $out['data'] = self::syncData();
                break;
            case 'settings':
                $out['data'] = self::settingsData($req);
                break;
            default:
                $out['data'] = null;
        }
        return Response::json($out);
    }

    /** GET /api/management/sales-analytics/invoices/{id}?mode= — normalised invoice (never upstream HTML). */
    public static function invoice(Request $req): Response
    {
        $modeRaw = (string) ($req->query('mode') ?? Settings::get('btgt.classificationMode'));
        $mode = Classify::isMode($modeRaw) ? $modeRaw : 'AUTO';
        $d = Analytics::invoiceDetail(mb_substr((string) ($req->params['id'] ?? ''), 0, 64), $mode);
        if (!$d) {
            throw HttpError::notFound('Падаан олдсонгүй.');
        }
        return Response::json($d + ['mode' => $mode, 'modeLabel' => Classify::MODE_LABELS[$mode]]);
    }
}
