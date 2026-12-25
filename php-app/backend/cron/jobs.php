<?php

declare(strict_types=1);

/*
 * Scheduled jobs runner (replaces `npm run jobs:run` of the Next.js app).
 * PRIVATE directory only; it is never reachable through a URL.
 *
 * cPanel → Cron Jobs (every 5 minutes):
 *   /usr/local/bin/php /home/<user>/enp-private/backend/cron/jobs.php >> /home/<user>/enp-private/backend/storage/logs/cron.log 2>&1
 *
 * Options:
 *   --dry-run   evaluate every step, change nothing, send nothing
 *   --check     print the configuration problems (names only, never values) and exit
 *   --help
 *
 * Safety:
 *   - CLI only (refuses any web SAPI).
 *   - One run at a time: the "scheduler" row in job_locks (shared with the old
 *     Node runner, so the two can never run concurrently — but disable the old
 *     cron anyway, see docs/CPANEL_PHP_DEPLOYMENT_MN.md).
 *   - Bounded: each step does a limited amount of work; no infinite loop.
 *   - CRON_ENABLED=false in .env turns the runner off without editing cron.
 */

if (PHP_SAPI !== 'cli' && PHP_SAPI !== 'phpdbg') {
    if (isset($_SERVER['REQUEST_METHOD'])) { // a web request: never runnable from a URL
        http_response_code(404);
        exit;
    }
    // Started by cron with a CGI binary: say so instead of failing silently.
    echo 'АЛДАА: PHP CLI шаардлагатай (одоо ' . PHP_SAPI . '). Cron-д /opt/cpanel/ea-php83/root/usr/bin/php ашиглана уу.' . PHP_EOL;
    exit(3);
}

require dirname(__DIR__) . '/bootstrap.php';

use App\Jobs\Scheduler;
use App\Support\Compat;
use App\Support\Env;
use App\Support\EnvCheck;

$args = array_slice($argv ?? [], 1);
if (in_array('--help', $args, true) || in_array('-h', $args, true)) {
    fwrite(STDOUT, "Usage: php cron/jobs.php [--dry-run] [--check]\n");
    exit(0);
}
$stamp = gmdate('Y-m-d\TH:i:s\Z');

if (in_array('--check', $args, true)) {
    // Hosting compatibility (names and yes/no only) + configuration problems (names only, never values).
    $compat = Compat::report();
    fwrite(STDOUT, "[$stamp] Хостингийн нийцэл:\n");
    foreach ($compat as $c) {
        fwrite(STDOUT, ' ' . ($c['ok'] ? '[OK]  ' : ($c['required'] ? '[ДУТУУ]' : '[-]   ')) . ' ' . $c['name'] . "\n");
    }
    $issues = EnvCheck::issues();
    $lines = array_map(fn ($i) => ($i['level'] === 'error' ? 'АЛДАА' : 'анхааруулга') . ': ' . $i['message'], $issues);
    fwrite(STDOUT, $issues ? "Тохиргооны асуудал:\n - " . implode("\n - ", $lines) . "\n" : "Тохиргоо хэвийн.\n");
    $failed = array_filter($compat, fn ($c) => $c['required'] && !$c['ok']) || array_filter($issues, fn ($i) => $i['level'] === 'error');
    exit($failed ? 1 : 0);
}

if (!Env::bool('CRON_ENABLED', true)) {
    fwrite(STDOUT, "[$stamp] CRON_ENABLED=false — алгаслаа.\n");
    exit(0);
}

$dryRun = in_array('--dry-run', $args, true);
@set_time_limit(9 * 60); // below the 10-minute scheduler lock TTL

try {
    $r = Scheduler::run('CRON', $dryRun);
    if (!$dryRun) {
        Scheduler::pruneRuns();
    }
    $steps = [];
    foreach ($r['steps'] as $name => $s) {
        $steps[] = $name . '=' . (is_array($s) && isset($s['error']) ? 'ERROR' : 'ok');
    }
    fwrite(STDOUT, "[$stamp] " . ($dryRun ? 'DRY-RUN ' : '') . $r['status'] . ' run=' . $r['runId'] . ($steps ? ' ' . implode(' ', $steps) : '') . "\n");
    exit(in_array($r['status'], ['SUCCESS', 'LOCKED'], true) ? 0 : 1);
} catch (\Throwable $e) {
    // Messages may come from the DB driver: keep them short and never print credentials.
    fwrite(STDERR, "[$stamp] FAILED: " . App\Support\Redact::text(mb_substr($e->getMessage(), 0, 300)) . "\n");
    exit(2);
}
