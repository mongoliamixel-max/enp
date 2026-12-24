<?php

declare(strict_types=1);

namespace App\Btgt;

/**
 * SSRF / mutation guard for every BTGT request (src/server/btgt/urls.ts).
 * Only HTTPS requests to an approved host and to known READ-ONLY paths are
 * allowed; anything that looks like a state-changing operation is refused.
 */
final class Urls
{
    public const CUSTOMER_ORDERS_PATH = '/index.php/home/index/OrderListShop2/0/0';
    public const READ_ONLY_PATHS = [
        '/index.php/home/index/closedorderlist',
        '/index.php/home/index/shopclosedorderlist/',
        '/index.php/shop/index/vieworder/',
    ];
    private const FORBIDDEN = '/(lock|unlock|delete|remove|edit|update|save|insert|cancel|approve|close(?!dorder)|logout|signout|exit)/i';

    public static function looksLikeMutation(string $path): bool
    {
        return (bool) preg_match(self::FORBIDDEN, str_replace('closedorderlist', '', strtolower($path)));
    }

    public static function isAllowedHost(string $host, ?array $env = null): bool
    {
        $env ??= Config::env();
        return in_array(strtolower($host), $env['allowedHosts'], true);
    }

    /** RFC 3986 reference resolution (enough for http(s) links found in pages). */
    public static function resolve(string $href, string $base): string
    {
        $href = trim($href);
        if (preg_match('#^[a-z][a-z0-9+.-]*:#i', $href)) {
            return $href;
        }
        $b = parse_url($base);
        if (!is_array($b) || empty($b['scheme']) || empty($b['host'])) {
            throw new UrlError('Буруу хаяг');
        }
        $origin = $b['scheme'] . '://' . (isset($b['user']) ? $b['user'] . (isset($b['pass']) ? ':' . $b['pass'] : '') . '@' : '') . $b['host'] . (isset($b['port']) ? ':' . $b['port'] : '');
        if (str_starts_with($href, '//')) {
            return $b['scheme'] . ':' . $href;
        }
        if ($href === '') {
            return $origin . ($b['path'] ?? '/') . (isset($b['query']) ? '?' . $b['query'] : '');
        }
        if ($href[0] === '#') {
            return $origin . ($b['path'] ?? '/') . (isset($b['query']) ? '?' . $b['query'] : '') . $href;
        }
        if ($href[0] === '?') {
            return $origin . ($b['path'] ?? '/') . $href;
        }
        if ($href[0] === '/') {
            $path = $href;
        } else {
            $dir = preg_replace('#/[^/]*$#', '/', $b['path'] ?? '/');
            $path = $dir . $href;
        }
        // remove dot segments in the path part
        [$p, $rest] = array_pad(preg_split('/(?=[?#])/', $path, 2), 2, '');
        $out = [];
        foreach (explode('/', $p) as $seg) {
            if ($seg === '..') {
                array_pop($out);
            } elseif ($seg !== '.') {
                $out[] = $seg;
            }
        }
        $p = implode('/', $out);
        return $origin . (str_starts_with($p, '/') ? $p : "/$p") . $rest;
    }

    /**
     * Resolve and validate a link. purpose: read | login | explore.
     * @return array{url:string,origin:string,host:string,path:string,search:string}
     */
    public static function safeUrl(string $href, string $purpose = 'read', ?array $env = null): array
    {
        $env ??= Config::env();
        try {
            $abs = self::resolve($href, $env['baseUrl'] . '/');
        } catch (UrlError) {
            throw new UrlError('Буруу хаяг');
        }
        $u = parse_url($abs);
        if (!is_array($u) || empty($u['host']) || preg_match('/[\s\\\\]/', $abs)) {
            throw new UrlError('Буруу хаяг');
        }
        if (strtolower($u['scheme'] ?? '') !== 'https') {
            throw new UrlError('Зөвхөн HTTPS хаяг зөвшөөрнө');
        }
        $host = strtolower($u['host']);
        if (!self::isAllowedHost($host, $env)) {
            throw new UrlError('Зөвшөөрөгдөөгүй сервер');
        }
        if (isset($u['user']) || isset($u['pass'])) {
            throw new UrlError('Хаягт нэвтрэх мэдээлэл байж болохгүй');
        }
        if (isset($u['port']) && (int) $u['port'] !== 443) {
            throw new UrlError('Зөвшөөрөгдөөгүй порт');
        }
        $rawPath = $u['path'] ?? '/';
        $path = strtolower(rawurldecode($rawPath));
        if (str_contains($path, '..')) {
            throw new UrlError('Буруу зам');
        }
        $search = isset($u['query']) && $u['query'] !== '' ? '?' . $u['query'] : '';
        $origin = "https://$host";
        $res = ['url' => $origin . $rawPath . $search, 'origin' => $origin, 'host' => $host, 'path' => $rawPath, 'search' => $search];
        if ($purpose === 'login') {
            if ($host !== 'app.gps.mn') {
                throw new UrlError('Зөвшөөрөгдөөгүй сервер');
            }
            if (preg_match(self::FORBIDDEN, $path)) {
                throw new UrlError('Зөвшөөрөгдөөгүй үйлдэл');
            }
            return $res;
        }
        if ($purpose === 'explore' && $search === '' && in_array($path, $env['explorerPages'], true)) {
            if (self::looksLikeMutation($path)) {
                throw new UrlError('Зөвшөөрөгдөөгүй үйлдэл');
            }
            return $res;
        }
        if ($origin === 'https://app.gps.mn' && $rawPath === self::CUSTOMER_ORDERS_PATH && $search === '') {
            return $res;
        }
        $ok = false;
        foreach (self::READ_ONLY_PATHS as $p) {
            if (str_starts_with($path, $p)) {
                $ok = true;
                break;
            }
        }
        if (!$ok) {
            throw new UrlError('Зөвхөн унших зөвшөөрөгдсөн хуудас биш');
        }
        if (preg_match(self::FORBIDDEN, str_replace('closedorderlist', '', $path))) {
            throw new UrlError('Зөвшөөрөгдөөгүй үйлдэл');
        }
        return $res;
    }

    /** Validate a link and return its stored form (path + query), or null. */
    public static function toStoredPath(?string $href, ?array $env = null): ?string
    {
        if ($href === null || $href === '' || preg_match('/^(javascript|data|mailto):/i', trim($href))) {
            return null;
        }
        try {
            $u = self::safeUrl($href, 'read', $env);
            return $u['path'] . $u['search'];
        } catch (UrlError) {
            return null;
        }
    }
}
