<?php

declare(strict_types=1);

namespace App\Auth;

use App\Http\HttpError;
use App\Security\RateLimiter;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;

/**
 * Administrative password reset (port of src/server/password-admin.ts):
 *   * the actor must be a SYSTEM_ADMIN and re-enter THEIR OWN password (step-up);
 *   * resetting ANOTHER ADMINISTRATOR also requires canResetAdminPasswords,
 *     which only an existing holder can grant;
 *   * an administrator cannot reset their own password here;
 *   * the target must be an active, already activated account;
 *   * on success, in ONE transaction: new hash, optional forced change, all
 *     sessions removed, push subscriptions and recovery codes revoked;
 *   * every attempt is audited WITHOUT any password.
 * There is no master password, bypass account or unauthenticated recovery.
 */
final class PasswordAdmin
{
    public const RESET_LIMIT = 10;

    /** "ok" | "self" | "not-admin" | "admin-target" */
    public static function permission(array $actorRoles, bool $actorCanResetAdmins, string $actorId, string $targetId, array $targetRoles): string
    {
        if (!in_array('SYSTEM_ADMIN', $actorRoles, true)) {
            return 'not-admin';
        }
        if ($actorId === $targetId) {
            return 'self';
        }
        if (in_array('SYSTEM_ADMIN', $targetRoles, true) && !$actorCanResetAdmins) {
            return 'admin-target';
        }
        return 'ok';
    }

    private static function deny(Actor $actor, ?string $targetId, string $reason, string $message, bool $access = false): never
    {
        Audit::log($actor->id, 'ADMIN_PASSWORD_RESET', 'EMPLOYEE', $targetId ?: null, ['ok' => false, 'reason' => $reason]);
        throw $access ? HttpError::forbidden($message) : new HttpError($message);
    }

    /** @return array{sessionsRevoked:int,mustChange:bool} */
    public static function reset(Actor $actor, string $targetId, string $password, string $confirm, bool $mustChange, string $actorPassword): array
    {
        if (!$actor->isAdmin()) {
            self::deny($actor, $targetId, 'NOT_ADMIN', 'Нууц үг солих эрх танд алга.', true);
        }
        if (!RateLimiter::hit("pwreset:{$actor->id}", self::RESET_LIMIT, 15 * 60_000)) {
            self::deny($actor, $targetId, 'RATE_LIMIT', 'Хэт олон оролдлого хийлээ. 15 минутын дараа дахин оролдоно уу.');
        }
        $me = Db::one('SELECT passwordHash, canResetAdminPasswords FROM employees WHERE id = ?', [$actor->id]);
        // Step-up: the administrator proves it is really them (a stolen open session is not enough).
        if (!$me || !$me['passwordHash'] || $actorPassword === '' || !Passwords::verify($actorPassword, $me['passwordHash'])) {
            self::deny($actor, $targetId, 'STEP_UP_FAILED', 'Таны (админы) өөрийн нууц үг буруу байна.');
        }
        $target = Db::one('SELECT id, isActive, employmentStatus, passwordHash, loginName, email FROM employees WHERE id = ?', [$targetId]);
        if (!$target) {
            self::deny($actor, $targetId, 'NOT_FOUND', 'Ажилтан олдсонгүй.');
        }
        $targetRoles = array_column(Db::all('SELECT r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = ?', [$targetId]), 'code');
        $perm = self::permission($actor->roles, (bool) $me['canResetAdminPasswords'], $actor->id, $targetId, $targetRoles);
        if ($perm === 'self') {
            self::deny($actor, $targetId, 'SELF', 'Өөрийн нууц үгийг «Бүртгэл» хэсгээс солино уу.');
        }
        if ($perm === 'admin-target') {
            self::deny($actor, $targetId, 'ADMIN_TARGET', 'Өөр админы нууц үг солих тусгай эрх танд алга.', true);
        }
        if ($perm !== 'ok') {
            self::deny($actor, $targetId, 'NOT_ADMIN', 'Нууц үг солих эрх танд алга.', true);
        }
        if (!$target['isActive'] || $target['employmentStatus'] !== 'ACTIVE') {
            self::deny($actor, $targetId, 'INACTIVE', 'Хандалт хаагдсан ажилтны нууц үгийг солих боломжгүй.');
        }
        if (!$target['passwordHash'] || (!$target['loginName'] && !$target['email'])) {
            self::deny($actor, $targetId, 'NOT_ACTIVATED', 'Ажилтан бүртгэлээ идэвхжүүлээгүй байна. Дэлгэрэнгүй хуудаснаас идэвхжүүлэх код үүсгэнэ үү.');
        }
        if ($err = Passwords::validate($password)) {
            throw new HttpError($err);
        }
        if (strlen($password) > Passwords::MAX_BYTES) {
            throw new HttpError('Нууц үг хэт урт байна (' . Passwords::MAX_BYTES . ' байтаас ихгүй).');
        }
        if ($password !== $confirm) {
            throw new HttpError('Шинэ нууц үг таарахгүй байна.');
        }
        $hash = Passwords::hash($password);
        $revoked = Db::transaction(function () use ($targetId, $hash, $mustChange) {
            $now = Clock::db();
            Db::update('employees', ['passwordHash' => $hash, 'mustChangePassword' => $mustChange ? 1 : 0, 'failedLoginCount' => 0, 'lockedUntil' => null, 'passwordChangedAt' => $now], ['id' => $targetId], true);
            Db::run("UPDATE employee_invitations SET revokedAt = ?, revokeReason = 'ADMIN_PASSWORD_RESET' WHERE employeeId = ? AND usedAt IS NULL AND revokedAt IS NULL", [$now, $targetId]);
            Db::run("UPDATE push_subscriptions SET isActive = 0, revokedAt = ?, revokeReason = 'ADMIN_PASSWORD_RESET', updatedAt = ? WHERE employeeId = ? AND isActive = 1", [$now, $now, $targetId]);
            return Db::run('DELETE FROM sessions WHERE employeeId = ?', [$targetId])->rowCount();
        });
        Audit::log($actor->id, 'ADMIN_PASSWORD_RESET', 'EMPLOYEE', $targetId, [
            'ok' => true, 'sessionsRevoked' => $revoked, 'mustChangePassword' => $mustChange, 'targetIsAdmin' => in_array('SYSTEM_ADMIN', $targetRoles, true),
        ]);
        return ['sessionsRevoked' => $revoked, 'mustChange' => $mustChange];
    }

    /** Grant / remove the right to reset other administrators' passwords (only a holder may; never the last holder). */
    public static function setAdminResetRight(Actor $actor, string $targetId, bool $value): void
    {
        if (!$actor->isAdmin()) {
            throw HttpError::forbidden();
        }
        if (!Db::value('SELECT canResetAdminPasswords FROM employees WHERE id = ?', [$actor->id])) {
            Audit::log($actor->id, 'ACCESS_DENIED', 'PERMISSION', 'admin.password.reset');
            throw HttpError::forbidden('Энэ эрхийг зөвхөн уг эрхтэй админ олгоно.');
        }
        $t = Db::one('SELECT id, isActive, canResetAdminPasswords FROM employees WHERE id = ?', [$targetId]);
        if (!$t) {
            throw new HttpError('Ажилтан олдсонгүй.');
        }
        $isAdmin = (bool) Db::value("SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = ? AND r.code = 'SYSTEM_ADMIN'", [$targetId]);
        if ($value && (!$t['isActive'] || !$isAdmin)) {
            throw new HttpError('Зөвхөн идэвхтэй системийн админд олгоно.');
        }
        if (!$value && $t['canResetAdminPasswords'] && (int) Db::value('SELECT COUNT(*) FROM employees WHERE canResetAdminPasswords = 1 AND isActive = 1') <= 1) {
            throw new HttpError('Сүүлийн эрх эзэмшигчээс эрхийг хасах боломжгүй.');
        }
        Db::update('employees', ['canResetAdminPasswords' => $value ? 1 : 0], ['id' => $targetId], true);
        Audit::log($actor->id, $value ? 'ADMIN_RESET_RIGHT_GRANTED' : 'ADMIN_RESET_RIGHT_REVOKED', 'EMPLOYEE', $targetId);
    }
}
