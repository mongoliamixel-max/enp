<?php

declare(strict_types=1);

namespace App\Http;

/**
 * HTTP response. JSON shape for every API call:
 *   success: { "ok": true,  "data": …, "message"?: "…" }
 *   failure: { "ok": false, "error": { "code": "…", "message": "…" } }
 */
final class Response
{
    /** @var array<string,string> */
    public array $headers = [];
    /** @var list<string> raw Set-Cookie header values */
    public array $cookies = [];
    /** @var (callable():void)|null streamed body (Excel export) */
    public $stream = null;

    public function __construct(public int $status = 200, public string $body = '')
    {
        $this->headers['Cache-Control'] = 'private, no-store';
        $this->headers['X-Content-Type-Options'] = 'nosniff';
    }

    public static function json(mixed $data, int $status = 200, ?string $message = null): self
    {
        $payload = ['ok' => $status < 400, 'data' => $data];
        if ($message !== null) {
            $payload['message'] = $message;
        }
        $r = new self($status, (string) json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
        $r->headers['Content-Type'] = 'application/json; charset=utf-8';
        return $r;
    }

    /** Success message without data (the Next.js ActionState { ok: true, message }). */
    public static function ok(string $message, mixed $data = null): self
    {
        return self::json($data, 200, $message);
    }

    /** @param array<string,mixed> $extra */
    public static function error(int $status, string $code, string $message, array $extra = []): self
    {
        $r = new self($status, (string) json_encode(['ok' => false, 'error' => ['code' => $code, 'message' => $message] + $extra], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        $r->headers['Content-Type'] = 'application/json; charset=utf-8';
        return $r;
    }

    public static function redirect(string $location, int $status = 303): self
    {
        $r = new self($status);
        $r->headers['Location'] = $location;
        return $r;
    }

    public function cookie(string $name, string $value, array $opts = []): self
    {
        $parts = [rawurlencode($name) . '=' . rawurlencode($value), 'Path=' . ($opts['path'] ?? '/')];
        if (isset($opts['expires'])) {
            $parts[] = 'Expires=' . gmdate('D, d M Y H:i:s', (int) $opts['expires']) . ' GMT';
        }
        if (isset($opts['maxAge'])) {
            $parts[] = 'Max-Age=' . (int) $opts['maxAge'];
        }
        if ($opts['httpOnly'] ?? true) {
            $parts[] = 'HttpOnly';
        }
        if ($opts['secure'] ?? false) {
            $parts[] = 'Secure';
        }
        $parts[] = 'SameSite=' . ($opts['sameSite'] ?? 'Lax');
        $this->cookies[] = implode('; ', $parts);
        return $this;
    }

    public function forgetCookie(string $name, bool $secure = false): self
    {
        return $this->cookie($name, '', ['maxAge' => 0, 'expires' => 1, 'secure' => $secure]);
    }

    public function send(): void
    {
        http_response_code($this->status);
        foreach ($this->headers as $k => $v) {
            header("$k: $v");
        }
        foreach ($this->cookies as $c) {
            header('Set-Cookie: ' . $c, false);
        }
        if ($this->stream) {
            ($this->stream)();
            return;
        }
        echo $this->body;
    }

    /** @return mixed decoded JSON (tests) */
    public function data(): mixed
    {
        return json_decode($this->body, true);
    }
}
