<?php

declare(strict_types=1);

namespace App\Security;

use App\Http\HttpError;
use App\Http\Request;
use App\Support\Env;

/**
 * CSRF protection for state-changing API calls (POST/PUT/PATCH/DELETE).
 * Next.js Server Actions checked the Origin automatically; the PHP API does:
 *   1. Origin (or Referer) must be the application's own origin, and
 *   2. double-submit token: the X-CSRF-Token header must equal the
 *      `mixel_csrf` cookie (readable by our own JavaScript only — SameSite=Lax).
 * The session cookie itself stays HttpOnly.
 */
final class Csrf
{
    public const COOKIE = 'mixel_csrf';
    public const HEADER = 'x-csrf-token';

    public static function isUnsafe(string $method): bool
    {
        return !in_array($method, ['GET', 'HEAD', 'OPTIONS'], true);
    }

    public static function newToken(): string
    {
        return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    }

    /** @return list<string> allowed origins: APP_URL (+ the Vite dev server outside production) */
    public static function allowedOrigins(): array
    {
        $origins = [self::origin(Env::appUrl())];
        if (!Env::isProduction()) {
            foreach (explode(',', (string) Env::get('DEV_ALLOWED_ORIGINS', 'http://localhost:5173,http://127.0.0.1:5173')) as $o) {
                $o = trim($o);
                if ($o !== '') {
                    $origins[] = self::origin($o);
                }
            }
        }
        return array_values(array_unique(array_filter($origins)));
    }

    private static function origin(string $url): string
    {
        $p = parse_url($url);
        if (!$p || empty($p['scheme']) || empty($p['host'])) {
            return '';
        }
        return strtolower($p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : ''));
    }

    public static function checkOrigin(Request $req): void
    {
        $origin = $req->header('origin');
        if ($origin === null || $origin === '' || $origin === 'null') {
            $ref = $req->header('referer');
            $origin = $ref ? self::origin($ref) : '';
        }
        // Same-host fallback: the request's own Host (covers deployments where
        // APP_URL is not yet set to the final domain).
        $own = $req->header('host') ? self::origin(($req->isSecure() ? 'https://' : 'http://') . $req->header('host')) : '';
        $allowed = self::allowedOrigins();
        if ($own) {
            $allowed[] = $own;
        }
        if ($origin === '' || !in_array(strtolower($origin), $allowed, true)) {
            throw new HttpError('Хүсэлтийн эх сурвалж зөвшөөрөгдөөгүй байна. Хуудсаа дахин ачаална уу.', 403, 'BAD_ORIGIN');
        }
    }

    public static function check(Request $req): void
    {
        self::checkOrigin($req);
        $cookie = $req->cookie(self::COOKIE) ?? '';
        $header = $req->header(self::HEADER) ?? '';
        if ($cookie === '' || strlen($cookie) < 20 || !hash_equals($cookie, $header)) {
            throw new HttpError('Хамгаалалтын түлхүүр хүчингүй байна. Хуудсаа дахин ачаална уу.', 403, 'CSRF');
        }
    }
}
