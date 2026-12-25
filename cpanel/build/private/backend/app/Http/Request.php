<?php

declare(strict_types=1);

namespace App\Http;

/** Immutable view of the incoming HTTP request. */
final class Request
{
    /** @var array<string,string> route parameters, set by the router */
    public array $params = [];
    /** @var array<string,mixed> request-scoped attributes (actor, session id …) */
    public array $attrs = [];
    private ?array $jsonBody = null;

    /**
     * @param array<string,string> $query
     * @param array<string,string> $headers lower-case names
     * @param array<string,string> $cookies
     */
    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $query = [],
        public readonly array $headers = [],
        public readonly array $cookies = [],
        public readonly string $body = '',
        public readonly string $ip = 'local',
    ) {
    }

    public static function fromGlobals(): self
    {
        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with($k, 'HTTP_')) {
                $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string) $v;
            }
        }
        if (isset($_SERVER['CONTENT_TYPE'])) {
            $headers['content-type'] = (string) $_SERVER['CONTENT_TYPE'];
        }
        $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
        $path = (string) (parse_url($uri, PHP_URL_PATH) ?: '/');
        $body = (string) file_get_contents('php://input', false, null, 0, 2_000_000);
        // Behind cPanel/Apache the client address is REMOTE_ADDR; X-Forwarded-For
        // is honoured only for rate-limit keys (as in the Next.js app), never for auth.
        $ip = trim(explode(',', $headers['x-forwarded-for'] ?? '')[0]) ?: (string) ($_SERVER['REMOTE_ADDR'] ?? 'local');
        return new self(
            strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')),
            rawurldecode($path),
            array_map('strval', array_filter($_GET, 'is_scalar')),
            $headers,
            array_map('strval', array_filter($_COOKIE, 'is_scalar')),
            $body,
            substr($ip, 0, 64),
        );
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    public function cookie(string $name): ?string
    {
        return $this->cookies[$name] ?? null;
    }

    public function query(string $name, ?string $default = null): ?string
    {
        $v = $this->query[$name] ?? null;
        return ($v === null || $v === '') ? $default : $v;
    }

    /** @return array<string,mixed> */
    public function json(): array
    {
        if ($this->jsonBody === null) {
            if ($this->body === '') {
                $this->jsonBody = [];
            } else {
                $data = json_decode($this->body, true, 32);
                if (!is_array($data)) {
                    throw new HttpError('Хүсэлтийн өгөгдөл буруу байна.', 400, 'INVALID_JSON');
                }
                $this->jsonBody = $data;
            }
        }
        return $this->jsonBody;
    }

    /** String field from the JSON body, trimmed to $max characters (like str(fd, name)). */
    public function str(string $name, int $max = 10000): string
    {
        $v = $this->json()[$name] ?? '';
        if (is_int($v) || is_float($v)) {
            $v = (string) $v;
        }
        return is_string($v) ? mb_substr($v, 0, $max) : '';
    }

    public function boolField(string $name): bool
    {
        $v = $this->json()[$name] ?? false;
        return $v === true || $v === 'on' || $v === 'true' || $v === 1;
    }

    /** @return list<string> */
    public function list(string $name, int $max = 1000): array
    {
        $v = $this->json()[$name] ?? [];
        // The SPA's FormData→JSON adapter sends a single value as a string.
        if (is_string($v) || is_int($v)) {
            $v = $v === '' ? [] : [$v];
        }
        if (!is_array($v)) {
            return [];
        }
        $out = [];
        foreach ($v as $item) {
            if (is_string($item) || is_int($item)) {
                $out[] = mb_substr((string) $item, 0, 200);
            }
        }
        return array_slice(array_values(array_unique($out)), 0, $max);
    }

    public function isSecure(): bool
    {
        return ($_SERVER['HTTPS'] ?? '') === 'on' || ($this->header('x-forwarded-proto') === 'https');
    }
}
