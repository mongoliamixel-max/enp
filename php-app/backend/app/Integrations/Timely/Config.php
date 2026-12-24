<?php

declare(strict_types=1);

namespace App\Integrations\Timely;

use App\Support\Env;

/**
 * Timely environment (timelyEnv()/timelyMode() in src/server/env.ts). The API
 * key is read only from the private .env (TIMELY_API_KEY); it is never sent
 * to the browser, logged or stored in the database.
 */
final class Config
{
    public static function env(): array
    {
        $key = trim((string) Env::get('TIMELY_API_KEY', ''));
        return [
            'baseUrl' => rtrim((string) (Env::get('TIMELY_API_BASE_URL') ?: 'https://api.timely.mn/openapi'), '/'),
            'apiKey' => $key,
            'notificationsEnabled' => Env::bool('TIMELY_NOTIFICATIONS_ENABLED'),
            'employeeSyncEnabled' => Env::bool('TIMELY_EMPLOYEE_SYNC_ENABLED'),
            'automationEnabled' => Env::bool('TIMELY_AUTOMATION_ENABLED'),
            // Built-in mock: defaults to on when no API key is configured.
            'mock' => Env::bool('TIMELY_MOCK', $key === ''),
        ];
    }

    /** "live" talks to api.timely.mn; "mock" uses the labelled mock service. */
    public static function mode(): string
    {
        $t = self::env();
        return !$t['mock'] && $t['apiKey'] !== '' ? 'live' : 'mock';
    }

    public static function isMock(): bool
    {
        return self::mode() === 'mock';
    }
}
