<?php

declare(strict_types=1);

namespace App\Auth;

use App\Http\HttpError;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;

/**
 * Account activation / password recovery with administrator-issued,
 * single-use, expiring codes (port of src/server/activation.ts). Only an
 * HMAC-SHA256 (key APP_SECRET) of the normalised code is stored — identical
 * to the Node implementation, so codes issued before the switch keep working.
 */
final class Activation
{
    public const TTL_MS = 72 * 60 * 60 * 1000;
    private const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
    private const INVALID = 'Код буруу, хугацаа нь дууссан эсвэл ашиглагдсан байна. Админаас шинэ код авна уу.';

    public static function generateCode(): string
    {
        $raw = '';
        foreach (str_split(random_bytes(8)) as $b) {
            $raw .= self::ALPHABET[ord($b) % 32];
        }
        return substr($raw, 0, 4) . '-' . substr($raw, 4);
    }

    public static function normalizeCode(string $input): string
    {
        return preg_replace('/[^A-Z0-9]/', '', strtoupper($input)) ?? '';
    }

    public static function secret(): string
    {
        $s = (string) Env::get('APP_SECRET', '');
        if (strlen($s) >= 32) {
            return $s;
        }
        throw new \RuntimeException('APP_SECRET is missing or shorter than 32 characters');
    }

    public static function hashCode(string $code): string
    {
        return hash_hmac('sha256', self::normalizeCode($code), self::secret());
    }

    public static function normalizePhone(?string $p): ?string
    {
        if (!$p) {
            return null;
        }
        $d = preg_replace('/\D/', '', $p) ?? '';
        if (strlen($d) < 6) {
            return null;
        }
        return strlen($d) > 8 ? substr($d, -8) : $d;
    }

    /** @param array{dataSource:string,phone:?string} $e */
    private static function timelyLogin(array $e): ?string
    {
        if ($e['dataSource'] !== 'TIMELY') {
            return null;
        }
        $p = self::normalizePhone($e['phone']);
        return ($p !== null && strlen($p) === 8) ? $p : null;
    }

    public static function revokeCodes(string $employeeId, string $reason): void
    {
        Db::run('UPDATE employee_invitations SET revokedAt = ?, revokeReason = ? WHERE employeeId = ? AND usedAt IS NULL AND revokedAt IS NULL', [Clock::db(), $reason, $employeeId]);
    }

    /** @return array{code:string,purpose:string,expiresAt:\DateTimeImmutable} */
    public static function issue(string $employeeId, string $actorId): array
    {
        $emp = Db::one('SELECT * FROM employees WHERE id = ?', [$employeeId]);
        if (!$emp) {
            throw new HttpError('Ажилтан олдсонгүй.');
        }
        if (!$emp['isActive'] || $emp['employmentStatus'] !== 'ACTIVE') {
            throw new HttpError('Хандалт хаагдсан ажилтанд код үүсгэх боломжгүй.');
        }
        $phone = self::timelyLogin($emp);
        if ($emp['dataSource'] === 'TIMELY' && !$phone) {
            throw new HttpError('Timely дээрх утасны дугаарыг шалгана уу.');
        }
        if ($phone && Db::one('SELECT id FROM employees WHERE id <> ? AND (phone = ? OR loginName = ? OR email = ?) LIMIT 1', [$employeeId, $phone, $phone, $phone])) {
            throw new HttpError('Утасны дугаар давхардсан байна. Бүртгэлийг шалгана уу.');
        }
        $purpose = $emp['passwordHash'] ? 'RESET' : 'ACTIVATE';
        $expires = Clock::now()->modify('+' . (self::TTL_MS / 1000) . ' seconds');
        self::revokeCodes($employeeId, 'REPLACED');
        for ($i = 0; $i < 5; $i++) {
            $code = self::generateCode();
            try {
                Db::insert('employee_invitations', [
                    'employeeId' => $employeeId,
                    'codeHash' => self::hashCode($code),
                    'purpose' => $purpose,
                    'createdById' => $actorId,
                    'expiresAt' => Clock::db($expires),
                    'createdAt' => Clock::db(),
                ]);
                Audit::log($actorId, $purpose === 'ACTIVATE' ? 'ACTIVATION_CODE_ISSUED' : 'RESET_CODE_ISSUED', 'EMPLOYEE', $employeeId, ['expiresAt' => Clock::iso($expires)]);
                return ['code' => $code, 'purpose' => $purpose, 'expiresAt' => $expires];
            } catch (\Throwable $e) {
                if (!Db::isUniqueViolation($e)) {
                    throw $e;
                }
            }
        }
        throw new HttpError('Код үүсгэж чадсангүй. Дахин оролдоно уу.');
    }

    /** @return array<string,mixed>|null invitation joined with its employee */
    private static function findValid(string $code): ?array
    {
        if (strlen(self::normalizeCode($code)) !== 8) {
            return null;
        }
        $inv = Db::one(
            'SELECT i.id, i.employeeId, i.purpose, i.usedAt, i.revokedAt, i.expiresAt,
                    e.firstName, e.fullName, e.dataSource, e.phone, e.loginName, e.isActive, e.employmentStatus, e.activatedAt
             FROM employee_invitations i JOIN employees e ON e.id = i.employeeId WHERE i.codeHash = ?',
            [self::hashCode($code)],
        );
        if (!$inv || $inv['usedAt'] || $inv['revokedAt'] || Clock::fromDb($inv['expiresAt']) <= Clock::now()) {
            return null;
        }
        if ($inv['dataSource'] === 'TIMELY' && !self::timelyLogin($inv)) {
            return null;
        }
        if (!$inv['isActive'] || $inv['employmentStatus'] !== 'ACTIVE') {
            return null;
        }
        if (!in_array($inv['purpose'], ['ACTIVATE', 'RESET'], true)) {
            return null;
        }
        return $inv;
    }

    /** Step 1 (no state change). */
    public static function check(string $code): array
    {
        $inv = self::findValid($code);
        if (!$inv) {
            return ['ok' => false, 'message' => self::INVALID];
        }
        return [
            'ok' => true,
            'firstName' => $inv['firstName'] ?? $inv['fullName'],
            'purpose' => $inv['purpose'],
            'phoneLogin' => $inv['dataSource'] === 'TIMELY',
            'suggestedLogin' => self::timelyLogin($inv) ?? $inv['loginName'] ?? self::normalizePhone($inv['phone']) ?? '',
        ];
    }

    /** Step 2: set login name + password, consume the code (single use, transactional). */
    public static function complete(string $code, string $loginName, string $password, string $confirm): array
    {
        $inv = self::findValid($code);
        if (!$inv) {
            return ['ok' => false, 'message' => self::INVALID];
        }
        $login = Passwords::normalizeLogin($loginName);
        $phone = self::timelyLogin($inv);
        if ($phone && $login !== $phone) {
            return ['ok' => false, 'message' => 'Timely-д бүртгэлтэй дугаараа ашиглана уу.'];
        }
        if ($phone && self::normalizeCode($password) === self::normalizeCode($code)) {
            return ['ok' => false, 'message' => 'Түр нууц үгээс өөр нууц үг сонгоно уу.'];
        }
        if (!preg_match('/^[a-z0-9._@-]{3,40}$/', $login)) {
            return ['ok' => false, 'message' => 'Нэвтрэх нэр 3–40 тэмдэгт, латин үсэг, тоо, цэг, зураас байж болно.'];
        }
        if ($err = Passwords::validate($password)) {
            return ['ok' => false, 'message' => $err];
        }
        if ($password !== $confirm) {
            return ['ok' => false, 'message' => 'Нууц үг таарахгүй байна.'];
        }
        $taken = 'Энэ нэвтрэх нэрийг өөр хүн ашиглаж байна. Өөр нэр сонгоно уу.';
        if (Db::one('SELECT id FROM employees WHERE (loginName = ? OR email = ?) AND id <> ? LIMIT 1', [$login, $login, $inv['employeeId']])) {
            return ['ok' => false, 'message' => $taken];
        }
        $hash = Passwords::hash($password);
        $now = Clock::db();
        try {
            Db::transaction(function () use ($inv, $login, $hash, $now) {
                $used = Db::run('UPDATE employee_invitations SET usedAt = ? WHERE id = ? AND usedAt IS NULL AND revokedAt IS NULL AND expiresAt > ?', [$now, $inv['id'], $now])->rowCount();
                if ($used !== 1) {
                    throw new \DomainException('USED');
                }
                Db::update('employees', [
                    'loginName' => $login,
                    'passwordHash' => $hash,
                    'activatedAt' => $inv['activatedAt'] ?? $now,
                    'failedLoginCount' => 0,
                    'lockedUntil' => null,
                    // The person chose this password themselves: no forced change afterwards.
                    'mustChangePassword' => 0,
                    'passwordChangedAt' => $now,
                ], ['id' => $inv['employeeId']], true);
                Db::run('DELETE FROM sessions WHERE employeeId = ?', [$inv['employeeId']]);
                // Devices of the old sessions must not keep receiving this person's notifications.
                Db::run('UPDATE push_subscriptions SET isActive = 0, revokedAt = ?, revokeReason = ?, updatedAt = ? WHERE employeeId = ? AND isActive = 1', [$now, $inv['purpose'] === 'RESET' ? 'PASSWORD_RESET' : 'ACTIVATED', $now, $inv['employeeId']]);
            });
        } catch (\DomainException) {
            return ['ok' => false, 'message' => self::INVALID];
        } catch (\Throwable $e) {
            if (Db::isUniqueViolation($e)) {
                return ['ok' => false, 'message' => $taken];
            }
            throw $e;
        }
        Audit::log($inv['employeeId'], $inv['purpose'] === 'RESET' ? 'PASSWORD_RESET' : 'ACCOUNT_ACTIVATED', 'EMPLOYEE', $inv['employeeId']);
        return ['ok' => true, 'employeeId' => $inv['employeeId']];
    }
}
