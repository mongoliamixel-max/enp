<?php

declare(strict_types=1);

namespace App\Auth;

use App\Http\HttpError;
use App\Security\RateLimiter;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;

/** Login, password change (src/server/auth.ts verifyLogin, src/app/actions/auth.ts). */
final class AuthService
{
    public const LOCK_AFTER = 5;
    public const LOCK_MS = 15 * 60 * 1000;
    public const PASSWORD_CHANGE_PATH = '/account/password';
    private const GENERIC_FAIL = 'Нэвтрэх нэр эсвэл нууц үг буруу байна.';

    private static ?string $dummy = null;

    /** @return array{ok:true,employeeId:string}|array{ok:false,message:string} */
    public static function verifyLogin(string $identifier, string $password, string $ip): array
    {
        $login = Passwords::normalizeLogin($identifier);
        if ($login === '' || $password === '') {
            return ['ok' => false, 'message' => self::GENERIC_FAIL];
        }
        if (!RateLimiter::hit("login-ip:$ip", 30, 15 * 60 * 1000)) {
            return ['ok' => false, 'message' => 'Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу.'];
        }
        $emp = Db::one('SELECT id, passwordHash, lockedUntil, failedLoginCount, isActive, employmentStatus FROM employees WHERE loginName = ? OR email = ? LIMIT 1', [$login, $login]);
        if ($emp && $emp['lockedUntil'] && Clock::fromDb($emp['lockedUntil']) > Clock::now()) {
            return ['ok' => false, 'message' => 'Олон удаа буруу оролдсон тул 15 минут түр хаагдлаа.'];
        }
        // Always run bcrypt so response time does not reveal whether the account exists.
        self::$dummy ??= Passwords::hash(bin2hex(random_bytes(16)));
        $valid = Passwords::verify($password, ($emp['passwordHash'] ?? null) ?: self::$dummy);
        if (!$emp || !$emp['passwordHash'] || !$valid) {
            if ($emp) {
                $count = (int) $emp['failedLoginCount'] + 1;
                $lock = $count >= self::LOCK_AFTER;
                Db::update('employees', [
                    'failedLoginCount' => $lock ? 0 : $count,
                    'lockedUntil' => $lock ? Clock::db(Clock::now()->modify('+' . (self::LOCK_MS / 1000) . ' seconds')) : null,
                ], ['id' => $emp['id']], true);
                if ($lock) {
                    Audit::log(null, 'LOGIN_LOCKED', 'EMPLOYEE', $emp['id'], ['ip' => $ip]);
                }
            }
            return ['ok' => false, 'message' => self::GENERIC_FAIL];
        }
        if (!$emp['isActive'] || $emp['employmentStatus'] !== 'ACTIVE') {
            Audit::log($emp['id'], 'LOGIN_DENIED_INACTIVE', 'EMPLOYEE', $emp['id'], ['ip' => $ip]);
            return ['ok' => false, 'message' => 'Таны эрх хаагдсан байна. Хүний нөөц эсвэл системийн админд хандана уу.'];
        }
        Db::update('employees', ['failedLoginCount' => 0, 'lockedUntil' => null, 'lastActivityAt' => Clock::db()], ['id' => $emp['id']], true);
        Audit::log($emp['id'], 'LOGIN', 'EMPLOYEE', $emp['id'], ['ip' => $ip]);
        return ['ok' => true, 'employeeId' => $emp['id']];
    }

    /**
     * Own password change (also completes an administrator-forced change).
     * Other sessions are signed out; the current one stays.
     */
    public static function changePassword(Actor $user, string $sessionId, string $current, string $next, string $confirm): string
    {
        if (!RateLimiter::hit("pw:{$user->id}", 5, 15 * 60 * 1000)) {
            throw new HttpError('Хэт олон оролдлого. Түр хүлээнэ үү.', 429, 'RATE_LIMITED');
        }
        $emp = Db::one('SELECT passwordHash, mustChangePassword FROM employees WHERE id = ?', [$user->id]);
        if (!$emp || !Passwords::verify($current, $emp['passwordHash'])) {
            throw new HttpError('Одоогийн нууц үг буруу байна.');
        }
        if ($err = Passwords::validate($next)) {
            throw new HttpError($err);
        }
        if ($next !== $confirm) {
            throw new HttpError('Шинэ нууц үг таарахгүй байна.');
        }
        if (Passwords::verify($next, $emp['passwordHash'])) {
            throw new HttpError('Шинэ нууц үг өмнөхөөсөө өөр байх ёстой.');
        }
        Db::update('employees', ['passwordHash' => Passwords::hash($next), 'mustChangePassword' => 0, 'passwordChangedAt' => Clock::db()], ['id' => $user->id], true);
        Sessions::revokeAll($user->id, $sessionId); // sign out other devices
        Audit::log($user->id, 'PASSWORD_CHANGED', 'EMPLOYEE', $user->id, ['forced' => (bool) $emp['mustChangePassword']]);
        return 'Нууц үг солигдлоо. Бусад төхөөрөмжөөс гарлаа.';
    }
}
