<?php

declare(strict_types=1);

namespace App\Integrations\Timely;

use App\Support\Env;
use App\Support\IntegrationLog;

/**
 * Timely OpenAPI client, built only from the official spec
 * (https://developer.timely.mn/openapi.en.json, v1.0.0) — port of
 * src/server/timely/client.ts. No other endpoint or field is used.
 *
 *   POST /auth/token               {apiKey} -> 1-hour JWT (10 calls/min per key+IP)
 *   GET  /company                  company:read
 *   GET  /employees                employee:read
 *   GET  /employees/attendance     attendance:read (one worker, per day)
 *   GET  /employees/attendance-summary  attendance:read
 *   GET  /request-types            attendance:read
 *   POST /notifications            notification:send, Bearer timely_sk_..., Idempotency-Key
 *
 * Every response is checked for BOTH the HTTP status and the envelope's
 * `success`. Only allowlisted employee fields leave this class.
 *
 * Shared hosting has no long-lived process, so the access token is cached in
 * the private storage directory, encrypted (AES-256-GCM, key derived from
 * APP_SECRET), until shortly before it expires.
 */
final class Client
{
    public const DOCUMENTED_EMPLOYEE_FIELDS = ['workerId', 'firstname', 'lastname', 'phone', 'register', 'tinNumber', 'position', 'isFullTime', 'employmentStatus', 'division', 'annualLeave'];

    /** @var callable|null test hook: fn(string $method, string $url, array $headers, ?string $body): array{status:?int,body:?string,headers:array<string,string>} */
    public static $transport = null;

    private static ?array $memoryToken = null;

    public static function keyFingerprint(string $k): string
    {
        return hash('sha256', $k);
    }

    // ------------------------------------------------------------------ http

    /** @return array{status:?int,json:?array,raw:mixed,headers:array<string,string>,networkError:?string} */
    private static function http(string $method, string $path, array $headers, ?string $body, string $operation): array
    {
        $url = Config::env()['baseUrl'] . $path;
        $started = microtime(true);
        $resp = self::$transport ? (self::$transport)($method, $url, $headers, $body) : self::curl($method, $url, $headers, $body);
        $ms = (int) round((microtime(true) - $started) * 1000);
        if ($resp['status'] === null) {
            IntegrationLog::write('TIMELY', $operation, 'ERROR', 'Сүлжээний алдаа (' . ($resp['error'] ?? 'error') . ')', null, $ms);
            return ['status' => null, 'json' => null, 'raw' => null, 'headers' => [], 'networkError' => $resp['error'] ?? 'error'];
        }
        $raw = json_decode((string) $resp['body'], true);
        $json = is_array($raw) && isset($raw['success']) && is_bool($raw['success']) ? $raw : null;
        $ok = $resp['status'] >= 200 && $resp['status'] < 300 && ($json['success'] ?? false) === true;
        IntegrationLog::write('TIMELY', $operation, $ok ? 'INFO' : ($resp['status'] === 429 ? 'WARN' : 'ERROR'), $ok ? 'Амжилттай' : 'HTTP ' . $resp['status'], $resp['status'], $ms);
        return ['status' => $resp['status'], 'json' => $json, 'raw' => $raw, 'headers' => $resp['headers'], 'networkError' => null];
    }

    private static function curl(string $method, string $url, array $headers, ?string $body): array
    {
        if (!str_starts_with($url, 'https://') && Env::isProduction()) {
            return ['status' => null, 'error' => 'insecure-url'];
        }
        $respHeaders = [];
        $ch = curl_init($url);
        $h = [];
        foreach ($headers as $k => $v) {
            $h[] = "$k: $v";
        }
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $h,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$respHeaders) {
                $p = strpos($line, ':');
                if ($p !== false) {
                    $respHeaders[strtolower(trim(substr($line, 0, $p)))] = trim(substr($line, $p + 1));
                }
                return strlen($line);
            },
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        $out = curl_exec($ch);
        if ($out === false) {
            $err = curl_errno($ch) === CURLE_OPERATION_TIMEDOUT ? 'TimeoutError' : 'NetworkError';
            curl_close($ch);
            return ['status' => null, 'error' => $err];
        }
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        return ['status' => $status, 'body' => (string) $out, 'headers' => $respHeaders];
    }

    private static function retryAfter(array $headers): ?int
    {
        $v = $headers['retry-after'] ?? '';
        return preg_match('/^\d+$/', trim($v)) ? (int) $v : null;
    }

    private static function requireKey(): string
    {
        $k = Config::env()['apiKey'];
        if ($k === '') {
            throw new TimelyError('Timely API түлхүүр тохируулаагүй байна.', null, 'config');
        }
        return $k;
    }

    // ------------------------------------------------------------------ token cache

    private static function cacheFile(): string
    {
        $dir = dirname(__DIR__, 3) . '/storage/cache';
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        return $dir . '/timely-token.bin';
    }

    private static function cacheKey(): ?string
    {
        $s = (string) Env::get('APP_SECRET', '');
        return strlen($s) >= 32 ? hash('sha256', 'timely-token-cache|' . $s, true) : null;
    }

    private static function readCache(string $keyHash): ?array
    {
        $t = self::$memoryToken;
        if ($t && $t['keyHash'] === $keyHash) {
            return $t;
        }
        $k = self::cacheKey();
        $f = self::cacheFile();
        if (!$k || !is_file($f)) {
            return null;
        }
        $bin = (string) @file_get_contents($f);
        if (strlen($bin) < 29) {
            return null;
        }
        $plain = openssl_decrypt(substr($bin, 28), 'aes-256-gcm', $k, OPENSSL_RAW_DATA, substr($bin, 0, 12), substr($bin, 12, 16));
        $data = $plain === false ? null : json_decode($plain, true);
        return is_array($data) && ($data['keyHash'] ?? '') === $keyHash ? $data : null;
    }

    private static function writeCache(array $data): void
    {
        self::$memoryToken = $data;
        $k = self::cacheKey();
        if (!$k) {
            return; // no APP_SECRET: memory only (one exchange per request)
        }
        $iv = random_bytes(12);
        $tag = '';
        $enc = openssl_encrypt((string) json_encode($data), 'aes-256-gcm', $k, OPENSSL_RAW_DATA, $iv, $tag, '', 16);
        if ($enc !== false) {
            $f = self::cacheFile();
            @file_put_contents($f, $iv . $tag . $enc, LOCK_EX);
            @chmod($f, 0600);
        }
    }

    public static function clearTokenCache(): void
    {
        self::$memoryToken = null;
        @unlink(self::cacheFile());
    }

    /** Exchange the API key for an access token, cached until shortly before expiry. @return array{token:string,scopes:list<string>} */
    public static function accessToken(bool $force = false): array
    {
        $apiKey = self::requireKey();
        $keyHash = self::keyFingerprint($apiKey);
        $nowMs = (int) floor(microtime(true) * 1000);
        if (!$force && ($c = self::readCache($keyHash)) && $c['expiresAt'] > $nowMs + 60_000) {
            return ['token' => $c['token'], 'scopes' => $c['scopes']];
        }
        $r = self::http('POST', '/auth/token', ['Content-Type' => 'application/json'], (string) json_encode(['apiKey' => $apiKey]), 'auth/token');
        if ($r['status'] === null) {
            throw new TimelyError('Timely-тэй холбогдож чадсангүй (сүлжээ).', null, 'network');
        }
        if ($r['status'] === 429) {
            throw new TimelyError('Токен авах хүсэлт хэт олон байна. Түр хүлээнэ үү.', 429, 'rate', self::retryAfter($r['headers']));
        }
        if ($r['status'] === 401) {
            throw new TimelyError('Timely API түлхүүр буруу эсвэл идэвхгүй байна.', 401, 'auth');
        }
        if ($r['status'] !== 200 || !($r['json']['success'] ?? false)) {
            throw new TimelyError("Timely токен олгосонгүй (HTTP {$r['status']}).", $r['status'], $r['status'] >= 500 ? 'server' : 'validation');
        }
        $t = $r['json']['result'] ?? null;
        if (!is_array($t) || !is_string($t['accessToken'] ?? null) || strlen($t['accessToken']) < 10 || ($t['tokenType'] ?? null) !== 'Bearer'
            || !is_int($t['expiresIn'] ?? null) || $t['expiresIn'] <= 0 || !is_array($t['scopes'] ?? null)) {
            throw new TimelyError('Timely-н хариу баримт бичигтэй тохирохгүй байна (token).', $r['status'], 'invalid_response');
        }
        $scopes = array_values(array_filter($t['scopes'], 'is_string'));
        self::writeCache(['token' => $t['accessToken'], 'expiresAt' => $nowMs + $t['expiresIn'] * 1000, 'keyHash' => $keyHash, 'scopes' => $scopes]);
        return ['token' => $t['accessToken'], 'scopes' => $scopes];
    }

    private static function getWithToken(string $path, string $operation): mixed
    {
        for ($attempt = 0; $attempt < 2; $attempt++) {
            $token = self::accessToken($attempt > 0)['token'];
            $r = self::http('GET', $path, ['Authorization' => "Bearer $token", 'Accept' => 'application/json'], null, $operation);
            if ($r['status'] === null) {
                throw new TimelyError('Timely-тэй холбогдож чадсангүй (сүлжээ).', null, 'network');
            }
            if ($r['status'] === 401 && $attempt === 0) {
                self::clearTokenCache(); // expired/revoked token: exchange once more
                continue;
            }
            if ($r['status'] === 401) {
                throw new TimelyError('Timely нэвтрэлт амжилтгүй (401).', 401, 'auth');
            }
            if ($r['status'] === 403) {
                throw new TimelyError('Timely түлхүүрт энэ үйлдлийн эрх (scope) олгогдоогүй байна.', 403, 'scope');
            }
            if ($r['status'] === 429) {
                throw new TimelyError('Timely хүсэлтийн хязгаарт хүрлээ. Түр хүлээнэ үү.', 429, 'rate', self::retryAfter($r['headers']));
            }
            if ($r['status'] === 404) {
                throw new TimelyError('Timely-д олдсонгүй (404).', 404, 'not_found');
            }
            if ($r['status'] !== 200 || !$r['json'] || $r['json']['success'] !== true) {
                throw new TimelyError("Timely алдаа (HTTP {$r['status']}).", $r['status'], $r['status'] >= 500 ? 'server' : 'validation');
            }
            return $r['json']['result'] ?? null;
        }
        throw new TimelyError('Timely нэвтрэлт амжилтгүй.', 401, 'auth');
    }

    // ------------------------------------------------------------------ operations

    /** @return array{id:int,name:?string} */
    public static function company(): array
    {
        $r = self::getWithToken('/company', 'company');
        if (!is_array($r) || !is_int($r['id'] ?? null) || (isset($r['name']) && !is_string($r['name']))) {
            throw new TimelyError('Timely-н хариу баримт бичигтэй тохирохгүй байна (company).', 200, 'invalid_response');
        }
        return ['id' => $r['id'], 'name' => $r['name'] ?? null];
    }

    public static function employees(): array
    {
        $r = self::getWithToken('/employees', 'employees');
        if (!is_array($r) || !array_is_list($r)) {
            throw new TimelyError('Timely-н хариу баримт бичигтэй тохирохгүй байна (employees).', 200, 'invalid_response');
        }
        return self::parseEmployeeList($r);
    }

    private static function optString(array $item, string $k, array &$issues): bool
    {
        if (!array_key_exists($k, $item) || $item[$k] === null || is_string($item[$k])) {
            return true;
        }
        $issues[$k] = ($issues[$k] ?? 0) + 1;
        return false;
    }

    private static function clean(mixed $v): ?string
    {
        $t = is_string($v) ? trim($v) : '';
        return $t === '' ? null : $t;
    }

    /** Validate items against the documented EmployeeListItem; keep allowlisted fields only. */
    public static function parseEmployeeList(array $items): array
    {
        $workers = [];
        $fieldIssues = [];
        $unknown = [];
        $documented = array_flip(self::DOCUMENTED_EMPLOYEE_FIELDS);
        $invalid = 0;
        foreach ($items as $item) {
            if (!is_array($item) || array_is_list($item) && $item !== []) {
                $invalid++;
                $fieldIssues['(бичлэг)'] = ($fieldIssues['(бичлэг)'] ?? 0) + 1;
                continue;
            }
            foreach (array_keys($item) as $k) {
                if (!isset($documented[$k])) {
                    $unknown[mb_substr((string) $k, 0, 40)] = true;
                }
            }
            $issues = [];
            $ok = true;
            if (!is_int($item['workerId'] ?? null) || $item['workerId'] <= 0) {
                $issues['workerId'] = 1;
                $ok = false;
            }
            foreach (['firstname', 'lastname', 'phone', 'position', 'employmentStatus'] as $k) {
                $ok = self::optString($item, $k, $issues) && $ok;
            }
            $div = $item['division'] ?? null;
            if ($div !== null && (!is_array($div) || !is_int($div['id'] ?? null) || (isset($div['name']) && !is_string($div['name'])))) {
                $issues['division'] = 1;
                $ok = false;
            }
            if (!$ok) {
                $invalid++;
                foreach ($issues as $f => $n) {
                    $fieldIssues[$f] = ($fieldIssues[$f] ?? 0) + 1;
                }
                continue;
            }
            $workers[] = [
                'workerId' => $item['workerId'],
                'firstName' => self::clean($item['firstname'] ?? null),
                'lastName' => self::clean($item['lastname'] ?? null),
                'phone' => is_string($item['phone'] ?? null) ? $item['phone'] : null,
                'position' => self::clean($item['position'] ?? null),
                'employmentStatus' => self::clean($item['employmentStatus'] ?? null),
                'division' => $div ? ['id' => $div['id'], 'name' => self::clean($div['name'] ?? null)] : null,
            ];
        }
        $u = array_keys($unknown);
        sort($u);
        return ['workers' => $workers, 'invalid' => $invalid, 'fieldIssues' => $fieldIssues, 'unknownFields' => array_slice($u, 0, 30)];
    }

    private static function parseQuota(mixed $q): ?array
    {
        $c = fn ($x) => is_array($x) && is_int($x['limit'] ?? null) && is_int($x['remaining'] ?? null);
        if (!is_array($q) || !$c($q['sends'] ?? null) || !$c($q['broadcasts'] ?? null) || !is_string($q['resetsAt'] ?? null)) {
            return null;
        }
        return [
            'sends' => ['limit' => $q['sends']['limit'], 'remaining' => $q['sends']['remaining']],
            'broadcasts' => ['limit' => $q['broadcasts']['limit'], 'remaining' => $q['broadcasts']['remaining']],
            'resetsAt' => $q['resetsAt'],
        ];
    }

    private static function unmatchedWorkerIds(mixed $u): ?array
    {
        if (!is_array($u)) {
            return null;
        }
        $ids = $u['workerIds'] ?? [];
        if (!is_array($ids)) {
            return null;
        }
        foreach ($ids as $i) {
            if (!is_int($i)) {
                return null;
            }
        }
        return array_values($ids);
    }

    /**
     * POST /notifications with the API key itself (documented) and an Idempotency-Key.
     * Body: title, body, to.workerIds — nothing else (no click_action / deep links).
     */
    public static function sendNotification(array $input): array
    {
        $apiKey = self::requireKey();
        $body = [
            'title' => mb_substr($input['title'], 0, 255),
            'body' => mb_substr($input['body'], 0, 2000),
            'to' => ['workerIds' => array_slice(array_values(array_unique(array_map('intval', $input['workerIds']))), 0, 1000)],
        ];
        $r = self::http('POST', '/notifications', [
            'Content-Type' => 'application/json',
            'Authorization' => "Bearer $apiKey",
            'Idempotency-Key' => mb_substr($input['idempotencyKey'], 0, 255),
        ], (string) json_encode($body, JSON_UNESCAPED_UNICODE), 'notifications');
        $msg = is_string($r['json']['message'] ?? null) ? $r['json']['message'] : '';
        $result = is_array($r['raw']) && is_array($r['raw']['result'] ?? null) ? $r['raw']['result'] : null;
        $quota = $result ? self::parseQuota($result['quota'] ?? null) : null;
        if ($r['status'] === null) {
            return ['ok' => false, 'httpStatus' => null, 'kind' => 'network', 'message' => "Сүлжээний алдаа ({$r['networkError']})"];
        }
        if ($r['status'] === 200 && ($r['json']['success'] ?? null) === true) {
            $s = $r['json']['result'] ?? null;
            $un = is_array($s) ? self::unmatchedWorkerIds($s['unmatched'] ?? null) : null;
            if (!is_array($s) || !is_int($s['notificationId'] ?? null) || !is_int($s['recipientCount'] ?? null) || $un === null
                || (array_key_exists('duplicate', $s) && !is_bool($s['duplicate']))) {
                return ['ok' => false, 'httpStatus' => 200, 'kind' => 'invalid_response', 'message' => 'Timely-н хариу баримт бичигтэй тохирохгүй байна.'];
            }
            return ['ok' => true, 'notificationId' => $s['notificationId'], 'recipientCount' => $s['recipientCount'], 'unmatchedWorkerIds' => $un, 'duplicate' => ($s['duplicate'] ?? false) === true, 'quota' => $quota];
        }
        return match ($r['status']) {
            400 => ['ok' => false, 'httpStatus' => 400, 'kind' => 'validation', 'message' => $msg ?: 'Хүсэлтийн өгөгдөл буруу'],
            401 => ['ok' => false, 'httpStatus' => 401, 'kind' => 'auth', 'message' => $msg ?: 'Түлхүүр буруу эсвэл идэвхгүй'],
            403 => ['ok' => false, 'httpStatus' => 403, 'kind' => 'scope', 'message' => $msg ?: 'notification:send эрх олгогдоогүй'],
            409 => ['ok' => false, 'httpStatus' => 409, 'kind' => 'conflict', 'message' => $msg ?: 'Ижил Idempotency-Key-тэй хүсэлт боловсруулагдаж байна', 'retryAfterSec' => 30],
            422 => ['ok' => false, 'httpStatus' => 422, 'kind' => 'no_match', 'message' => $msg ?: 'Идэвхтэй ажилтан олдсонгүй', 'unmatchedWorkerIds' => self::unmatchedWorkerIds($result['unmatched'] ?? null) ?? []],
            429 => ['ok' => false, 'httpStatus' => 429, 'kind' => 'rate', 'message' => $msg ?: 'Хязгаарт хүрсэн', 'retryAfterSec' => self::retryAfter($r['headers']) ?? 60, 'quota' => $quota],
            200 => ['ok' => false, 'httpStatus' => 200, 'kind' => 'invalid_response', 'message' => $msg ?: 'success=false'],
            default => ['ok' => false, 'httpStatus' => $r['status'], 'kind' => $r['status'] >= 500 ? 'server' : 'validation', 'message' => $msg ?: "HTTP {$r['status']}"],
        };
    }

    // ------------------------------------------------------------------ attendance

    /** "none" (null, [] or {}), "present" (anything else) or "unknown" (field missing). */
    public static function requestsState(array $day): string
    {
        if (!array_key_exists('requests', $day)) {
            return 'unknown';
        }
        $v = $day['requests'];
        if ($v === null) {
            return 'none';
        }
        if (is_array($v)) {
            return $v ? 'present' : 'none';
        }
        return 'unknown';
    }

    /** Documented AttendanceDay fields only; everything else is dropped. */
    public static function parseAttendanceDays(array $items): array
    {
        $days = [];
        $invalid = 0;
        foreach ($items as $item) {
            if (!is_array($item) || !is_string($item['date'] ?? null) || !preg_match('/^\d{4}-\d{2}-\d{2}/', $item['date'])
                || (isset($item['clockIn']) && !is_string($item['clockIn'])) || (isset($item['clockOut']) && !is_string($item['clockOut']))) {
                $invalid++;
                continue;
            }
            $days[] = [
                'date' => substr($item['date'], 0, 10),
                'clockIn' => self::clean($item['clockIn'] ?? null),
                'clockOut' => self::clean($item['clockOut'] ?? null),
                'requests' => self::requestsState($item),
            ];
        }
        return ['days' => $days, 'invalid' => $invalid];
    }

    public static function employeeAttendance(int $workerId, string $dateFrom, string $dateTo): array
    {
        $q = http_build_query(['dateFrom' => $dateFrom, 'dateTo' => $dateTo, 'workerId' => (string) $workerId]);
        $r = self::getWithToken("/employees/attendance?$q", 'employees/attendance');
        if (!is_array($r) || !is_int($r['workerId'] ?? null) || !is_array($r['attendance'] ?? null)) {
            throw new TimelyError('Timely-н хариу баримт бичигтэй тохирохгүй байна (attendance).', 200, 'invalid_response');
        }
        if ($r['workerId'] !== $workerId) {
            throw new TimelyError('Timely өөр ажилтны ирц буцаалаа.', 200, 'invalid_response');
        }
        return ['workerId' => $workerId] + self::parseAttendanceDays($r['attendance']);
    }

    public static function validDay(string $day): bool
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $day, $m)) {
            return false;
        }
        return checkdate((int) $m[2], (int) $m[3], (int) $m[1]);
    }

    /** @param array{workerId?:int,phone?:string} $identity */
    public static function attendanceSummary(array $identity, string $dateFrom, string $dateTo): array
    {
        if (!self::validDay($dateFrom) || !self::validDay($dateTo) || $dateFrom > $dateTo) {
            throw new TimelyError('Эхлэх болон дуусах огноогоо шалгана уу.', null, 'validation');
        }
        $query = ['dateFrom' => $dateFrom, 'dateTo' => $dateTo];
        if (isset($identity['workerId'])) {
            if ($identity['workerId'] < 1) {
                throw new TimelyError('Timely ажилтны дугаар буруу байна.', null, 'validation');
            }
            $query['workerId'] = (string) $identity['workerId'];
        } else {
            $phone = preg_replace('/^\+?976(?=\d{8}$)/', '', preg_replace('/[\s()-]/', '', (string) ($identity['phone'] ?? '')) ?? '') ?? '';
            if (!preg_match('/^\d{8}$/', $phone)) {
                throw new TimelyError('Утасны 8 оронтой дугаар оруулна уу.', null, 'validation');
            }
            $query['phone'] = $phone;
        }
        $s = self::getWithToken('/employees/attendance-summary?' . http_build_query($query), 'employees/attendance-summary');
        $num = fn ($k) => is_int($s[$k] ?? null) || is_float($s[$k] ?? null);
        $optStr = fn ($k) => !isset($s[$k]) || is_string($s[$k]);
        $valid = is_array($s) && is_int($s['workerId'] ?? null) && $s['workerId'] > 0 && $optStr('workerName') && $optStr('division') && $optStr('position')
            && $num('supposedWorkDays') && $num('supposedWorkHours') && $num('workedDays') && $num('workedHours') && $num('supposedWorkDaysOfMonth');
        if (!$valid || (isset($identity['workerId']) && $s['workerId'] !== $identity['workerId'])) {
            throw new TimelyError('Timely ирцийн товчооны хариу тохирохгүй байна.', 200, 'invalid_response');
        }
        // register and other identifiers are dropped here.
        return [
            'workerId' => $s['workerId'],
            'workerName' => $s['workerName'] ?? null,
            'division' => $s['division'] ?? null,
            'position' => $s['position'] ?? null,
            'supposedWorkDays' => $s['supposedWorkDays'],
            'supposedWorkHours' => $s['supposedWorkHours'],
            'workedDays' => $s['workedDays'],
            'workedHours' => $s['workedHours'],
            'supposedWorkDaysOfMonth' => $s['supposedWorkDaysOfMonth'],
        ];
    }

    public static function requestTypes(): array
    {
        $r = self::getWithToken('/request-types?lang=mn', 'request-types');
        if (!is_array($r) || !array_is_list($r)) {
            throw new TimelyError('Timely-н хариу баримт бичигтэй тохирохгүй байна (request-types).', 200, 'invalid_response');
        }
        $out = [];
        foreach ($r as $i) {
            if (is_array($i) && is_int($i['id'] ?? null) && is_string($i['code'] ?? null)) {
                $out[] = ['id' => $i['id'], 'code' => $i['code'], 'name' => is_string($i['name'] ?? null) ? $i['name'] : null, 'groupCode' => is_array($i['group'] ?? null) && is_string($i['group']['code'] ?? null) ? $i['group']['code'] : null];
            }
        }
        return $out;
    }
}
