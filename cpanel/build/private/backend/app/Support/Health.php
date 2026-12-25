<?php

declare(strict_types=1);

namespace App\Support;

use App\Integrations\Timely\Config as TimelyConfig;
use App\Integrations\Timely\Service as Timely;

/** Health and status figures for the management screens (src/server/health.ts). No secrets, no personal data. */
final class Health
{
    public static function system(?\DateTimeImmutable $now = null): array
    {
        $now ??= Clock::now();
        $s = Settings::all();
        $lastRun = Db::one("SELECT id, status, startedAt, finishedAt, summary FROM job_runs WHERE job = 'SCHEDULER' AND dryRun = 0 AND status <> 'LOCKED' ORDER BY startedAt DESC LIMIT 1");
        $lastOk = Db::one("SELECT id, status, startedAt FROM job_runs WHERE job = 'SCHEDULER' AND dryRun = 0 AND status = 'SUCCESS' ORDER BY startedAt DESC LIMIT 1");
        $live = Timely::notificationsLive();
        $scopes = Timely::grantedScopes();
        $mock = TimelyConfig::isMock();
        $missingScopes = $mock ? [] : array_values(array_diff(Timely::REQUIRED_SCOPES, $scopes));
        $paused = $s['timely.notifyPausedUntil'] !== '' && new \DateTimeImmutable($s['timely.notifyPausedUntil']) > $now ? $s['timely.notifyPausedUntil'] : '';
        $cronAge = $lastRun ? (int) round((Clock::ms($now) - Clock::ms(Clock::fromDb($lastRun['startedAt']))) / 60000) : null;
        $quota = $s['timely.quota'] !== '' ? json_decode($s['timely.quota'], true) : null;
        $current = Timely::scopesCurrent($s);

        $alerts = [];
        if ($mock) {
            $alerts[] = ['level' => 'warning', 'text' => 'Timely API түлхүүр тохируулаагүй тул туршилтын (MOCK) горимд ажиллаж байна.', 'href' => '/management/timely'];
        }
        if (!$mock && !$current) {
            $alerts[] = ['level' => 'warning', 'text' => 'Timely холболтыг одоогоор шалгаагүй байна.', 'href' => '/management/timely'];
        }
        if ($missingScopes && $current) {
            $alerts[] = ['level' => 'warning', 'text' => 'Timely түлхүүрт дутуу эрх: ' . implode(', ', $missingScopes) . '.', 'href' => '/management/timely'];
        }
        if ($paused && $s['timely.notifyPauseReason'] === 'QUOTA') {
            $alerts[] = ['level' => 'error', 'text' => 'Timely-н өдрийн мэдэгдлийн квот дууссан. Шинэчлэгдэх хүртэл илгээхгүй.', 'href' => '/management/timely'];
        }
        if ($paused && $s['timely.notifyPauseReason'] === 'AUTH') {
            $alerts[] = ['level' => 'error', 'text' => 'Timely нэвтрэлт/эрхийн алдааны улмаас мэдэгдлийн дараалал зогссон.', 'href' => '/management/timely'];
        }
        if ($cronAge === null) {
            $alerts[] = ['level' => 'warning', 'text' => 'Товлосон ажил (cron) одоогоор нэг ч удаа ажиллаагүй.', 'href' => '/management/settings'];
        } elseif ($cronAge > 30) {
            $alerts[] = ['level' => 'warning', 'text' => "Товлосон ажил (cron) сүүлд $cronAge минутын өмнө ажилласан.", 'href' => '/management/settings'];
        }
        $env = TimelyConfig::env();
        unset($env['apiKey']); // never sent to the browser
        $env['hasKey'] = TimelyConfig::env()['apiKey'] !== '';
        return [
            'mode' => $mock ? 'mock' : 'live',
            'env' => $env,
            'live' => $live,
            'testMode' => $s['timely.notifyTestMode'] !== 'false',
            'scopes' => $scopes,
            'missingScopes' => $missingScopes,
            'pausedUntil' => $paused,
            'pauseReason' => $s['timely.notifyPauseReason'],
            'quota' => is_array($quota) ? $quota : null,
            'lastRun' => $lastRun ? ['status' => $lastRun['status'], 'startedAt' => Clock::isoFromDb($lastRun['startedAt']), 'finishedAt' => Clock::isoFromDb($lastRun['finishedAt']), 'summary' => $lastRun['summary']] : null,
            'lastOkRun' => $lastOk ? ['startedAt' => Clock::isoFromDb($lastOk['startedAt'])] : null,
            'cronAgeMin' => $cronAge,
            'settings' => Settings::publicView($s),
            'alerts' => $alerts,
        ];
    }
}
