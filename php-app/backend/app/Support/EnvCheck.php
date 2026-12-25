<?php

declare(strict_types=1);

namespace App\Support;

use App\Integrations\Timely\Config as TimelyConfig;

/**
 * Configuration problems shown to administrators (port of validateEnv() in
 * src/server/env.ts). Messages name variables only — never their values.
 */
final class EnvCheck
{
    private const LEGACY_VARS = [
        'VIBER_MODE', 'VIBER_API_ENABLED', 'VIBER_AUTH_TOKEN', 'VIBER_BOT_URI', 'VIBER_WEBHOOK_URL', 'VIBER_BOT_NAME',
        'VIBER_BOT_AVATAR', 'VIBER_API_BASE_URL', 'VIBER_TEST_MODE', 'VIBER_TEST_RECIPIENT_LIMIT', 'TIMELY_MODE',
        'TIMELY_API_ENABLED', 'TIMELY_API_TOKEN', 'TIMELY_APP_URL', 'ATTENDANCE_AUTOMATION_ENABLED', 'AI_ENABLED', 'TELEGRAM_BOT_TOKEN', 'WHATSAPP_TOKEN',
    ];

    /** @return list<array{level:string,message:string}> */
    public static function issues(): array
    {
        $out = [];
        $prod = Env::isProduction();
        $err = function (string $m) use (&$out, $prod) {
            $out[] = ['level' => $prod ? 'error' : 'warn', 'message' => $m];
        };
        $hasDb = (string) Env::get('DATABASE_URL', '') !== '' || (string) Env::get('DB_DATABASE', '') !== '';
        if (!$hasDb) {
            $out[] = ['level' => 'error', 'message' => 'DATABASE_URL (эсвэл DB_HOST/DB_DATABASE/DB_USERNAME/DB_PASSWORD) тохируулаагүй'];
        } elseif ((string) Env::get('DATABASE_URL', '') !== '' && !preg_match('#^mysql://#', (string) Env::get('DATABASE_URL'))) {
            $out[] = ['level' => 'error', 'message' => 'DATABASE_URL нь mysql:// хаяг байх ёстой (MySQL / MariaDB)'];
        }
        if (strlen((string) Env::get('APP_SECRET', '')) < 32) {
            $out[] = ['level' => 'error', 'message' => 'APP_SECRET 32-оос дээш тэмдэгт байх ёстой (идэвхжүүлэх кодын hash-д ашиглана)'];
        }
        $appUrl = Env::appUrl();
        if ($prod && !str_starts_with($appUrl, 'https://') && !preg_match('#^http://(localhost|127\.0\.0\.1)(:\d+)?(/|$)#', $appUrl)) {
            $err('Production орчинд APP_URL нь https:// хаяг байх ёстой');
        }
        $t = TimelyConfig::env();
        if ($prod && $t['mock']) {
            $out[] = ['level' => 'warn', 'message' => 'Timely ТУРШИЛТЫН (mock) горимд байна: TIMELY_API_KEY-г бөглөж, TIMELY_MOCK=false болгоно уу'];
        }
        if ($t['apiKey'] !== '' && !str_starts_with($t['apiKey'], 'timely_sk_')) {
            $out[] = ['level' => 'warn', 'message' => 'TIMELY_API_KEY нь timely_sk_ угтвартай байх ёстой'];
        }
        if ($t['automationEnabled'] && !$t['notificationsEnabled']) {
            $out[] = ['level' => 'warn', 'message' => 'TIMELY_AUTOMATION_ENABLED=true боловч TIMELY_NOTIFICATIONS_ENABLED=false: сануулга зөвхөн бүртгэгдэнэ'];
        }
        if ($prod && (string) Env::get('SEED_DEMO_PASSWORD', '') !== '') {
            $out[] = ['level' => 'warn', 'message' => 'Production орчинд SEED_DEMO_PASSWORD хэрэггүй — устгана уу'];
        }
        if ($t['notificationsEnabled'] && $t['apiKey'] === '') {
            $out[] = ['level' => 'warn', 'message' => 'TIMELY_NOTIFICATIONS_ENABLED=true боловч TIMELY_API_KEY хоосон'];
        }
        $pushOn = Env::get('WEB_PUSH_ENABLED') === 'true';
        $pub = (string) (Env::get('VAPID_PUBLIC_KEY') ?: Env::get('NEXT_PUBLIC_VAPID_PUBLIC_KEY', ''));
        $priv = (string) Env::get('VAPID_PRIVATE_KEY', '');
        $subject = (string) Env::get('VAPID_SUBJECT', '');
        if ($pushOn && ($pub === '' || $priv === '')) {
            $out[] = ['level' => 'warn', 'message' => 'WEB_PUSH_ENABLED=true боловч VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY хоосон: Web Push ажиллахгүй (Timely хэвээр)'];
        }
        if ($pushOn && !preg_match('#^(mailto:|https://)#', $subject)) {
            $out[] = ['level' => 'warn', 'message' => 'VAPID_SUBJECT нь mailto:... эсвэл https://... хэлбэртэй байх ёстой'];
        }
        if ($priv !== '' && $pub !== '' && $priv === $pub) {
            $out[] = ['level' => 'warn', 'message' => 'VAPID_PRIVATE_KEY нь нийтийн түлхүүртэй ижил байна — түлхүүрээ шалгана уу'];
        }
        if ($pushOn && $prod && !str_starts_with((string) Env::get('APP_URL', ''), 'https://')) {
            $out[] = ['level' => 'warn', 'message' => 'Web Push болон PWA суулгалт HTTPS шаардана: APP_URL-ээ шалгана уу'];
        }
        $btgtKey = (string) Env::get('BTGT_SESSION_ENCRYPTION_KEY', '');
        if ($btgtKey !== '' && strlen($btgtKey) < 16) {
            $out[] = ['level' => 'warn', 'message' => 'BTGT_SESSION_ENCRYPTION_KEY 16-аас дээш тэмдэгт байх ёстой (богино бол BTGT сесс хадгалагдахгүй)'];
        }
        $base = (string) Env::get('BTGT_BASE_URL', '');
        if ($base !== '') {
            $u = parse_url($base);
            if (!is_array($u) || ($u['scheme'] ?? '') !== 'https' || ($u['host'] ?? '') !== 'app.gps.mn' || isset($u['user']) || isset($u['pass']) || isset($u['port'])) {
                $err('BTGT_BASE_URL нь https://app.gps.mn серверийн хаяг байх ёстой');
            }
        }
        $legacy = array_values(array_filter(self::LEGACY_VARS, fn ($k) => (string) Env::get($k, '') !== ''));
        if ($legacy) {
            $out[] = ['level' => 'warn', 'message' => 'Ашиглагдахаа больсон хувьсагчид (устгаж болно): ' . implode(', ', $legacy)];
        }
        return $out;
    }
}
