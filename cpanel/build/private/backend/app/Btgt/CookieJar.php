<?php

declare(strict_types=1);

namespace App\Btgt;

/**
 * Minimal RFC 6265 cookie jar (replaces tough-cookie): domain / host-only,
 * path, expiry and Secure are honoured; foreign-domain cookies are ignored.
 * Serialised only inside the encrypted session.
 */
final class CookieJar
{
    /** @var array<string,array{name:string,value:string,domain:string,hostOnly:bool,path:string,expires:?int,secure:bool}> */
    private array $cookies = [];

    public static function fromArray(array $data): self
    {
        $j = new self();
        foreach ($data as $c) {
            if (is_array($c) && isset($c['name'], $c['value'], $c['domain'], $c['path'])) {
                $j->cookies[$c['domain'] . '|' . $c['path'] . '|' . $c['name']] = [
                    'name' => (string) $c['name'], 'value' => (string) $c['value'], 'domain' => (string) $c['domain'], 'hostOnly' => (bool) ($c['hostOnly'] ?? true),
                    'path' => (string) $c['path'], 'expires' => isset($c['expires']) ? (int) $c['expires'] : null, 'secure' => (bool) ($c['secure'] ?? false),
                ];
            }
        }
        return $j;
    }

    public function toArray(): array
    {
        $this->purge();
        return array_values($this->cookies);
    }

    /** Earliest expiry (unix seconds) among persistent cookies, or null. */
    public function earliestExpiry(): ?int
    {
        $e = array_filter(array_column($this->cookies, 'expires'), fn ($x) => $x !== null);
        return $e ? min($e) : null;
    }

    private function purge(): void
    {
        $now = time();
        $this->cookies = array_filter($this->cookies, fn ($c) => $c['expires'] === null || $c['expires'] > $now);
    }

    private static function defaultPath(string $path): string
    {
        if ($path === '' || $path[0] !== '/') {
            return '/';
        }
        $i = strrpos($path, '/');
        return $i === 0 ? '/' : substr($path, 0, $i);
    }

    private static function domainMatch(string $host, string $domain): bool
    {
        return $host === $domain || (str_ends_with($host, ".$domain") && !filter_var($host, FILTER_VALIDATE_IP));
    }

    private static function pathMatch(string $reqPath, string $cookiePath): bool
    {
        if ($reqPath === $cookiePath) {
            return true;
        }
        return str_starts_with($reqPath, $cookiePath) && (str_ends_with($cookiePath, '/') || ($reqPath[strlen($cookiePath)] ?? '') === '/');
    }

    public function setCookie(string $header, string $url): void
    {
        $u = parse_url($url);
        $host = strtolower($u['host'] ?? '');
        $parts = array_map('trim', explode(';', $header));
        $first = array_shift($parts);
        if ($first === null || !str_contains($first, '=')) {
            return;
        }
        [$name, $value] = explode('=', $first, 2);
        $name = trim($name);
        if ($name === '') {
            return;
        }
        $c = ['name' => $name, 'value' => trim($value), 'domain' => $host, 'hostOnly' => true, 'path' => self::defaultPath($u['path'] ?? '/'), 'expires' => null, 'secure' => false];
        $maxAge = null;
        foreach ($parts as $attr) {
            [$k, $v] = array_pad(explode('=', $attr, 2), 2, '');
            $k = strtolower(trim($k));
            $v = trim($v);
            if ($k === 'domain' && $v !== '') {
                $d = strtolower(ltrim($v, '.'));
                if (!self::domainMatch($host, $d)) {
                    return; // foreign domain: ignored
                }
                $c['domain'] = $d;
                $c['hostOnly'] = false;
            } elseif ($k === 'path' && str_starts_with($v, '/')) {
                $c['path'] = $v;
            } elseif ($k === 'expires' && $maxAge === null) {
                $t = strtotime($v);
                if ($t !== false) {
                    $c['expires'] = $t;
                }
            } elseif ($k === 'max-age' && preg_match('/^-?\d+$/', $v)) {
                $maxAge = (int) $v;
                $c['expires'] = $maxAge <= 0 ? 0 : time() + $maxAge;
            } elseif ($k === 'secure') {
                $c['secure'] = true;
            }
        }
        $key = $c['domain'] . '|' . $c['path'] . '|' . $c['name'];
        if ($c['expires'] !== null && $c['expires'] <= time()) {
            unset($this->cookies[$key]);
            return;
        }
        $this->cookies[$key] = $c;
    }

    public function header(string $url): string
    {
        $this->purge();
        $u = parse_url($url);
        $host = strtolower($u['host'] ?? '');
        $path = $u['path'] ?? '/';
        $https = strtolower($u['scheme'] ?? '') === 'https';
        $out = [];
        $list = array_values($this->cookies);
        usort($list, fn ($a, $b) => strlen($b['path']) <=> strlen($a['path']));
        foreach ($list as $c) {
            $domainOk = $c['hostOnly'] ? $host === $c['domain'] : self::domainMatch($host, $c['domain']);
            if ($domainOk && self::pathMatch($path, $c['path']) && (!$c['secure'] || $https)) {
                $out[] = $c['name'] . '=' . $c['value'];
            }
        }
        return implode('; ', $out);
    }
}
