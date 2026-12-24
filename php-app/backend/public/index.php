<?php

declare(strict_types=1);

/*
 * Public API entry point: https://enp.mn/api/... (and /n/{id} deep links).
 * Only this small file is inside the web root. The application code, vendor/
 * and .env are in the private directory.
 *
 * Private directory location, in order:
 *   1. MIXEL_PRIVATE_DIR (absolute path, e.g. set with SetEnv in .htaccess)
 *   2. ../../private/backend  (cPanel layout: public_html/api/index.php + ~/enp-private)
 *      — see docs/CPANEL_PHP_DEPLOYMENT_MN.md
 *   3. ..  (local development: php-app/backend/public/index.php)
 */

$candidates = array_filter([
    getenv('MIXEL_PRIVATE_DIR') ?: null,
    dirname(__DIR__, 2) . '/enp-private/backend',
    dirname(__DIR__),
]);
$bootstrap = null;
foreach ($candidates as $dir) {
    if (is_file($dir . '/bootstrap.php')) {
        $bootstrap = $dir . '/bootstrap.php';
        break;
    }
}
if ($bootstrap === null) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo '{"ok":false,"error":{"code":"CONFIG","message":"Серверийн тохиргоо дутуу байна."}}';
    exit;
}
require $bootstrap;

App\Kernel::create()->handle(App\Http\Request::fromGlobals())->send();
// Notifications queued by this request are delivered after the response is sent
// (or by the cron runner when the server cannot finish the response early).
App\Notifications\Dispatcher::afterResponse();
