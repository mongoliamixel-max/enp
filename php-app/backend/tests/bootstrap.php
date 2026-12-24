<?php

declare(strict_types=1);

/*
 * PHPUnit bootstrap. Integration tests need a SEPARATE database whose name ends
 * in "_test" (the same one the Node tests use, e.g. mixel_todo_test, already
 * migrated by Prisma). Its rows are wiped between tests. Set:
 *   PowerShell: $env:TEST_DATABASE_URL = "mysql://USER:PASSWORD@127.0.0.1:3306/mixel_todo_test"
 * Never point this at the development or production database.
 */

require dirname(__DIR__) . '/vendor/autoload.php';

date_default_timezone_set('UTC');
mb_internal_encoding('UTF-8');

// Ignore any developer .env: tests configure everything explicitly.
App\Support\Env::load('/nonexistent');
putenv('APP_ENV=test');
putenv('APP_URL=http://localhost:8000');
foreach (['TIMELY_API_KEY', 'TIMELY_NOTIFICATIONS_ENABLED', 'WEB_PUSH_ENABLED', 'VAPID_PRIVATE_KEY', 'BTGT_PASSWORD', 'BTGT_USERNAME'] as $k) {
    putenv($k);
}
$url = getenv('TEST_DATABASE_URL') ?: '';
if ($url !== '') {
    if (!preg_match('#^mysql://.+/[A-Za-z0-9_]+_test(\?.*)?$#', $url)) {
        fwrite(STDERR, "TEST_DATABASE_URL-ийн сангийн нэр _test-ээр төгсөх ёстой.\n");
        exit(1);
    }
    putenv('DATABASE_URL=' . $url);
} else {
    putenv('DATABASE_URL');
}

App\Security\RateLimiter::setDirectory(sys_get_temp_dir() . '/mixel-ratelimit-test-' . getmypid());
