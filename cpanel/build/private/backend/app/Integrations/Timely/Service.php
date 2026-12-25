<?php

declare(strict_types=1);

namespace App\Integrations\Timely;

use App\Support\Clock;
use App\Support\Db;
use App\Support\Settings;

/**
 * Chooses the real Timely API or the labelled mock and records connection
 * state (no secrets, no personal data) — port of src/server/timely/service.ts.
 */
final class Service
{
    public const REQUIRED_SCOPES = ['employee:read', 'attendance:read', 'notification:send'];
    public const OPTIONAL_SCOPES = ['company:read'];
    public const SCOPE_PURPOSE = [
        'company:read' => 'Байгууллагын нэрийг харуулах (заавал биш)',
        'employee:read' => 'Ажилтны мэдээлэл шинэчлэх (синк)',
        'attendance:read' => 'Ирц шалгаж цаг бүртгэлийн сануулга илгээх',
        'notification:send' => 'Timely апп руу мэдэгдэл илгээх',
    ];
    public const REQUEST_AUTOMATION_GAPS = [
        'Timely-ийн API нь хүлээгдэж буй хүсэлт болон батлах хүнийг заадаггүй.',
        'Энэ аппын Хүсэлт хэсэгт үүсгэсэн хүсэлтийн мэдэгдэл болон гараар илгээх мэдэгдэл тусдаа ажиллана.',
    ];

    public static function allScopes(): array
    {
        return [...self::REQUIRED_SCOPES, ...self::OPTIONAL_SCOPES];
    }

    public static function company(): array
    {
        return Config::isMock() ? Mock::COMPANY : Client::company();
    }

    public static function employees(): array
    {
        return Config::isMock() ? Mock::employees() : Client::employees();
    }

    public static function attendance(int $workerId, string $from, ?string $to = null): array
    {
        $to ??= $from;
        return Config::isMock() ? Mock::attendance($workerId, $from, $to) : Client::employeeAttendance($workerId, $from, $to);
    }

    public static function requestTypes(): array
    {
        return Config::isMock() ? Mock::requestTypes() : Client::requestTypes();
    }

    public static function send(array $input): array
    {
        return Config::isMock() ? Mock::send($input) : Client::sendNotification($input);
    }

    /** Is a real notification allowed right now? (env switch + key + live mode + admin activation) */
    public static function notificationsLive(): bool
    {
        $t = Config::env();
        if (Config::isMock() || !$t['notificationsEnabled'] || $t['apiKey'] === '') {
            return false;
        }
        return Settings::get('timely.notificationsActivated') === 'true';
    }

    public static function scopesCurrent(array $s): bool
    {
        $key = Config::env()['apiKey'];
        return $key !== '' && $s['timely.scopesCheckedAt'] !== '' && $s['timely.checkedKeyHash'] === Client::keyFingerprint($key);
    }

    /** Scopes granted to the key, as last reported by POST /auth/token (mock: all). */
    public static function grantedScopes(): array
    {
        if (Config::isMock()) {
            return self::allScopes();
        }
        $s = Settings::all();
        if (!self::scopesCurrent($s)) {
            return [];
        }
        return array_values(array_filter(explode(',', $s['timely.scopes'])));
    }

    public static function hasScope(string $scope): bool
    {
        return in_array($scope, self::grantedScopes(), true);
    }

    /** Token exchange (+ GET /company when allowed). Never returns the key or the token. */
    public static function testConnection(): array
    {
        if (Config::isMock()) {
            return ['ok' => true, 'mode' => 'mock', 'companyName' => Mock::COMPANY['name'], 'scopes' => self::allScopes(), 'missingScopes' => [], 'message' => 'Туршилтын (mock) горим: жинхэнэ Timely-д холбогдоогүй.'];
        }
        try {
            Client::clearTokenCache();
            $fingerprint = Client::keyFingerprint(Config::env()['apiKey']);
            $scopes = Client::accessToken(true)['scopes'];
            $now = Clock::iso(Clock::now());
            Settings::set('timely.scopes', implode(',', $scopes));
            Settings::set('timely.scopesCheckedAt', $now);
            Settings::set('timely.checkedKeyHash', $fingerprint);
            $missing = array_values(array_diff(self::REQUIRED_SCOPES, $scopes));
            $company = in_array('company:read', $scopes, true) ? Client::company() : null;
            Settings::set('timely.lastApiSuccessAt', $now);
            Settings::set('timely.companyName', (string) ($company['name'] ?? ''));
            // A successful test clears an auth pause on the notification queue.
            if (Settings::get('timely.notifyPauseReason') === 'AUTH') {
                Settings::set('timely.notifyPausedUntil', '');
                Settings::set('timely.notifyPauseReason', '');
            }
            return [
                'ok' => true,
                'mode' => 'live',
                'companyName' => $company['name'] ?? null,
                'scopes' => $scopes,
                'missingScopes' => $missing,
                'message' => $missing ? 'Холбогдлоо. Дутуу эрх: ' . implode(', ', $missing) : 'Timely-тэй амжилттай холбогдлоо. Бүх эрх байна.',
            ];
        } catch (\Throwable $e) {
            $message = $e instanceof TimelyError ? $e->getMessage() : 'Timely-тэй холбогдоход алдаа гарлаа.';
            Settings::set('timely.lastApiErrorAt', Clock::iso(Clock::now()));
            Settings::set('timely.lastApiError', mb_substr($message, 0, 300));
            return ['ok' => false, 'mode' => 'live', 'companyName' => null, 'scopes' => [], 'missingScopes' => self::REQUIRED_SCOPES, 'message' => $message];
        }
    }

    /**
     * "Ирцийн мэдээлэл шалгах": reads today's attendance of ONE linked active
     * employee and records only whether the documented fields are present.
     */
    public static function checkAttendanceAccess(?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $date = Clock::ubDay($now);
        $base = ['at' => Clock::iso($now), 'date' => $date];
        $save = function (array $r) {
            Settings::set('timely.attendanceCheck', (string) json_encode($r, JSON_UNESCAPED_UNICODE));
            return $r;
        };
        if (!Config::isMock() && !self::hasScope('attendance:read')) {
            return $save($base + ['ok' => false, 'message' => 'Түлхүүрт attendance:read эрх алга (эхлээд «Холболт шалгах»).']);
        }
        $wid = Db::value("SELECT timelyEmployeeId FROM employees WHERE isActive = 1 AND employmentStatus = 'ACTIVE' AND timelyEmployeeId IS NOT NULL ORDER BY timelySyncedAt DESC LIMIT 1");
        if (!$wid) {
            return $save($base + ['ok' => false, 'message' => 'Timely-тэй холбогдсон идэвхтэй ажилтан алга. Эхлээд ажилтны мэдээллийг шинэчилнэ үү.']);
        }
        try {
            $r = self::attendance((int) $wid, $date);
            $day = null;
            foreach ($r['days'] as $d) {
                if ($d['date'] === $date) {
                    $day = $d;
                }
            }
            Settings::set('timely.lastApiSuccessAt', Clock::iso($now));
            Settings::set('timely.lastAttendanceAt', Clock::iso($now));
            if (!$day) {
                return $save($base + ['ok' => false, 'message' => 'Ирцийн хариу ирсэн боловч өнөөдрийн мөр алга. Автомат сануулга энэ ажилтныг алгасна.']);
            }
            $known = $day['requests'] !== 'unknown';
            return $save($base + [
                'ok' => $known,
                'fields' => ['clockIn' => true, 'clockOut' => true, 'requests' => $known],
                'message' => $known ? 'Ирцийн мэдээлэл баримт бичигт заасан бүтэцтэй ирлээ.' : 'Ирцийн хариунд requests талбар алга — чөлөө/хүсэлтийг шалгах боломжгүй тул сануулга идэвхжүүлэхгүй.',
            ]);
        } catch (\Throwable $e) {
            $message = $e instanceof TimelyError ? $e->getMessage() : 'Ирцийн мэдээлэл авахад алдаа гарлаа.';
            Settings::set('timely.lastApiErrorAt', Clock::iso($now));
            Settings::set('timely.lastApiError', mb_substr("Ирц: $message", 0, 300));
            return $save($base + ['ok' => false, 'message' => $message]);
        }
    }
}
