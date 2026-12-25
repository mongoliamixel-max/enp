<?php

declare(strict_types=1);

/*
 * First system administrator on a NEW database, without a terminal (port of
 * scripts/create-admin.ts). PRIVATE directory, CLI only; run once as a cron job:
 *   php backend/cron/create-admin.php "Овог Нэр"      new employee
 *   php backend/cron/create-admin.php --login NAME     existing login name / e-mail
 * Prints a single-use activation code (72 h) for <APP_URL>/activate.
 *
 * It only bootstraps: once any active administrator exists it refuses, so it is
 * not a recovery backdoor and a repeating cron job cannot create more admins.
 */

if (PHP_SAPI !== 'cli' && PHP_SAPI !== 'phpdbg') {
    if (isset($_SERVER['REQUEST_METHOD'])) { // a web request: never runnable from a URL
        http_response_code(404);
        exit;
    }
    echo 'АЛДАА: PHP CLI шаардлагатай (одоо ' . PHP_SAPI . ').' . PHP_EOL;
    exit(3);
}

require dirname(__DIR__) . '/bootstrap.php';

use App\Auth\Activation;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;

$args = array_slice($argv ?? [], 1);
try {
    if (Db::value("SELECT 1 FROM employees e JOIN employee_roles er ON er.employeeId = e.id JOIN roles r ON r.id = er.roleId WHERE r.code = 'SYSTEM_ADMIN' AND e.isActive = 1 LIMIT 1")) {
        fwrite(STDOUT, "Идэвхтэй админ аль хэдийн байна — юу ч өөрчлөөгүй. Энэ cron-ыг устгана уу.\n");
        exit(4);
    }
    [$emp, $code, $expires] = Db::transaction(function () use ($args) {
        $now = Clock::db();
        if (($args[0] ?? '') === '--login') {
            $login = mb_strtolower(trim($args[1] ?? ''));
            $emp = $login === '' ? null : Db::one('SELECT id, fullName FROM employees WHERE loginName = ? OR email = ? LIMIT 1', [$login, $login]);
            if (!$emp) {
                throw new RuntimeException('Ийм нэвтрэх нэртэй ажилтан олдсонгүй.');
            }
        } else {
            $name = trim(implode(' ', $args));
            if (mb_strlen($name) < 2) {
                throw new RuntimeException('Нэрийг бичнэ үү: php create-admin.php "Овог Нэр"');
            }
            $parts = preg_split('/\s+/u', $name) ?: [$name];
            $id = Db::insert('employees', [
                'employeeCode' => 'ADM-' . (int) (microtime(true) * 1000), 'fullName' => mb_substr($name, 0, 120),
                'firstName' => $parts[count($parts) - 1], 'lastName' => count($parts) > 1 ? $parts[0] : null,
                'dataSource' => 'MANUAL', 'createdAt' => $now, 'updatedAt' => $now,
            ]);
            $emp = ['id' => $id, 'fullName' => $name];
        }
        foreach (['EMPLOYEE', 'MANAGER', 'SYSTEM_ADMIN'] as $role) {
            $roleId = Db::value('SELECT id FROM roles WHERE code = ?', [$role]);
            if (!$roleId) {
                throw new RuntimeException('roles хүснэгт хоосон — database.sql импортлогдоогүй байна.');
            }
            if (!Db::value('SELECT 1 FROM employee_roles WHERE employeeId = ? AND roleId = ?', [$emp['id'], $roleId])) {
                Db::insert('employee_roles', ['employeeId' => $emp['id'], 'roleId' => $roleId, 'createdAt' => $now], false);
            }
        }
        Db::run("UPDATE employees SET isActive = 1, employmentStatus = 'ACTIVE', updatedAt = ? WHERE id = ?", [$now, $emp['id']]);
        $i = Activation::issue($emp['id'], $emp['id']);
        Audit::log(null, 'ADMIN_BOOTSTRAP', 'EMPLOYEE', $emp['id']);
        return [$emp, $i['code'], $i['expiresAt']];
    });
    fwrite(STDOUT, "Системийн админ: {$emp['fullName']}\nИдэвхжүүлэх код: $code  (нэг удаа, " . $expires->format('Y-m-d H:i') . ' UTC хүртэл)' . "\nХаяг: " . Env::appUrl() . "/activate\nЭнэ cron-ыг болон энэ лог файлыг устгана уу.\n");
    exit(0);
} catch (\Throwable $e) {
    fwrite(STDOUT, 'АЛДАА: ' . App\Support\Redact::text(mb_substr($e->getMessage(), 0, 300)) . "\n");
    exit(2);
}
