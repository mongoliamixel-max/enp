<?php

declare(strict_types=1);

/*
 * Applies the PHP version's NON-DESTRUCTIVE SQL migrations (new tables only).
 * PRIVATE directory, CLI only. Usage:
 *   php backend/cron/migrate.php --dry-run   (lists what would run)
 *   php backend/cron/migrate.php
 * Without a terminal (cPanel): add it once as a cron job, or import the files
 * in database/migrations/ with phpMyAdmin — they are idempotent.
 */

if (PHP_SAPI !== 'cli' && PHP_SAPI !== 'phpdbg') {
    http_response_code(404);
    exit;
}

require dirname(__DIR__) . '/bootstrap.php';

use App\Support\Migrations;

$dry = in_array('--dry-run', array_slice($argv ?? [], 1), true);
$stamp = gmdate('Y-m-d\TH:i:s\Z');
try {
    $done = Migrations::apply($dry);
    fwrite(STDOUT, "[$stamp] " . ($dry ? 'DRY-RUN ' : '') . ($done ? 'migrations: ' . implode(', ', $done) : 'нэмэх migration алга') . "\n");
    exit(0);
} catch (\Throwable $e) {
    fwrite(STDERR, "[$stamp] FAILED: " . App\Support\Redact::text(mb_substr($e->getMessage(), 0, 300)) . "\n");
    exit(2);
}
