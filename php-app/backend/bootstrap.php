<?php

declare(strict_types=1);

/*
 * Shared bootstrap for the public API entry point and the CLI cron runner.
 * Lives in the PRIVATE directory; the public index.php only requires this file.
 */

require __DIR__ . '/vendor/autoload.php';

date_default_timezone_set('UTC'); // storage is UTC; business rules use App\Support\Clock::UB
mb_internal_encoding('UTF-8');
ini_set('display_errors', '0');   // errors go to the log, never to the browser
ini_set('log_errors', '1');

App\Support\Env::load();
