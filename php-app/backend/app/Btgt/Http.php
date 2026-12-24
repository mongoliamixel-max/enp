<?php

declare(strict_types=1);

namespace App\Btgt;

/**
 * Cookie-aware HTTP client for BTGT (src/server/btgt/http.ts). Redirects are
 * followed MANUALLY and each hop is validated (approved HTTPS host, read-only
 * path). Requests are throttled, time-limited, size-limited and honour
 * Retry-After. Cookies, passwords and raw HTML are never logged.
 */
final class Http
{
    private const MAX_REDIRECTS = 5;
    private const MAX_BODY = 8 * 1024 * 1024;

    public CookieJar $jar;
    public int $requests = 0;
    public ?int $lastStatus = null;
    private float $lastRequestAt = 0;

    /** @var null|callable(string $method, string $url, array $headers, ?string $body): array{status:?int,headers:array<string,list<string>>,body:string,error?:string} test hook */
    public static $transport = null;

    public function __construct(private array $env, ?CookieJar $jar = null)
    {
        $this->jar = $jar ?? new CookieJar();
    }

    /** Retry-After seconds or HTTP date -> ms (bounded 5 s .. 30 min). */
    public static function retryAfterMs(?string $header): int
    {
        if ($header === null || $header === '') {
            return 60_000;
        }
        if (is_numeric($header)) {
            $ms = (int) ((float) $header * 1000);
        } else {
            $t = strtotime($header);
            if ($t === false) {
                return 60_000;
            }
            $ms = ($t - time()) * 1000;
        }
        return min(30 * 60_000, max(5_000, $ms));
    }

    private function throttle(): void
    {
        $now = microtime(true) * 1000;
        $wait = $this->lastRequestAt + $this->env['delayMs'] - $now;
        if ($this->lastRequestAt > 0 && $wait > 0 && !self::$transport) {
            usleep((int) ($wait * 1000));
        }
        $this->lastRequestAt = microtime(true) * 1000;
    }

    /**
     * @param array{method?:string,form?:array<string,string|list<string>>,purpose?:string,referer?:string,ajax?:bool,csrfHeader?:string} $opts
     * @return array{status:int,url:string,html:string,redirectedTo:list<string>}
     */
    public function request(string $href, array $opts = []): array
    {
        $purpose = $opts['purpose'] ?? 'read';
        $u = Urls::safeUrl($href, $purpose, $this->env);
        $method = $opts['method'] ?? 'GET';
        if ($purpose === 'explore' && ($method !== 'GET' || isset($opts['form']))) {
            throw new UrlError('Судалгаа зөвхөн GET хүсэлт илгээнэ');
        }
        if ($purpose === 'read' && $method === 'POST') {
            $f = $opts['form'] ?? [];
            $exact = function (string ...$names) use ($f): bool {
                return count($names) === count($f) && !array_diff($names, array_keys($f));
            };
            $date = fn ($v) => is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v);
            $shipments = $u['path'] === '/index.php/home/index/ClosedOrderList' && $exact('searchdate', 'searchdate2', 'closeId', 'search') && ($f['closeId'] ?? null) === '0';
            $orders = $u['path'] === Urls::CUSTOMER_ORDERS_PATH
                && $exact('searchdate', 'searchdate2', 'manager[]', 'searchRD', 'searchNo', 'huviarlalt', 'devList', 'search')
                && $f['searchRD'] === '' && $f['searchNo'] === '' && $f['huviarlalt'] === '0'
                && is_string($f['devList']) && preg_match('/^[\d,]*$/', $f['devList'])
                && is_array($f['manager[]']) && !array_filter($f['manager[]'], fn ($id) => !preg_match('/^\d+$/', (string) $id));
            if ($u['search'] !== '' || !$date($f['searchdate'] ?? null) || !$date($f['searchdate2'] ?? null) || ($f['search'] ?? null) !== 'Хайх' || !($shipments || $orders)) {
                throw new UrlError('Зөвхөн тайлангийн хайлт зөвшөөрнө');
            }
        }
        $body = null;
        if (isset($opts['form'])) {
            $pairs = [];
            foreach ($opts['form'] as $k => $v) {
                foreach (is_array($v) ? $v : [$v] as $x) {
                    $pairs[] = rawurlencode((string) $k) . '=' . rawurlencode((string) $x);
                }
            }
            $body = str_replace('%20', '+', implode('&', $pairs));
        }
        $redirectedTo = [];
        $url = $u['url'];
        $origin = $u['origin'];
        for ($hop = 0; $hop <= self::MAX_REDIRECTS; $hop++) {
            $this->throttle();
            $headers = ['Accept' => 'text/html,application/xhtml+xml', 'Accept-Language' => 'mn,en;q=0.8', 'User-Agent' => 'MixelTodo-SalesSync/1.0 (read-only)'];
            $cookie = $this->jar->header($url);
            if ($cookie !== '') {
                $headers['Cookie'] = $cookie;
            }
            if (!empty($opts['ajax']) && $purpose === 'login' && $method === 'POST') {
                $headers['X-Requested-With'] = 'XMLHttpRequest';
                $headers['Origin'] = $origin;
                $headers['Accept'] = 'application/json, text/javascript, */*; q=0.01';
            }
            if (!empty($opts['csrfHeader']) && $method === 'POST' && $purpose === 'login') {
                $headers['X-CSRF-Token'] = $opts['csrfHeader'];
            }
            if (!empty($opts['referer'])) {
                $headers['Referer'] = $opts['referer'];
            }
            if ($body !== null) {
                $headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
            }
            $this->requests++;
            $res = self::$transport ? (self::$transport)($method, $url, $headers, $body) : $this->curl($method, $url, $headers, $body);
            if ($res['status'] === null) {
                throw new HttpError(($res['error'] ?? '') === 'timeout' ? 'BTGT сервер хугацаандаа хариу өгсөнгүй' : 'BTGT сервертэй холбогдож чадсангүй', null, true);
            }
            $h = array_change_key_case($res['headers'] ?? [], CASE_LOWER);
            foreach ($h['set-cookie'] ?? [] as $sc) {
                $this->jar->setCookie($sc, $url);
            }
            $status = $res['status'];
            if ($status === 429 || $status === 503) {
                throw new RateLimitError(self::retryAfterMs($h['retry-after'][0] ?? null), $status);
            }
            if ($status >= 300 && $status < 400) {
                $loc = $h['location'][0] ?? null;
                if (!$loc) {
                    throw new HttpError('Буруу чиглүүлэлт', $status);
                }
                try {
                    $target = Urls::resolve($loc, $url);
                    $tu = parse_url($target);
                    $tOrigin = strtolower(($tu['scheme'] ?? '') . '://' . ($tu['host'] ?? '')) . (isset($tu['port']) ? ':' . $tu['port'] : '');
                    $tPath = $tu['path'] ?? '/';
                    $loginPath = null;
                    if ($this->env['loginUrl'] !== '') {
                        try {
                            $loginPath = Urls::safeUrl($this->env['loginUrl'], 'login', $this->env)['path'];
                        } catch (UrlError) {
                        }
                    }
                    if ($purpose !== 'login' && $tOrigin === 'https://app.gps.mn' && ($tPath === '/' || preg_match('#/(login|signin)/?$#i', $tPath) || ($loginPath !== null && $tPath === $loginPath))) {
                        throw new SessionExpiredError();
                    }
                    $next = Urls::safeUrl($target, $purpose, $this->env);
                    if ($method === 'POST' && !in_array($status, [301, 302, 303], true)) {
                        throw new UrlError('POST хүсэлтийг давтан илгээхгүй');
                    }
                } catch (SessionExpiredError $e) {
                    throw $e;
                } catch (\Throwable) {
                    throw new UrlError('Чиглүүлэлтийг дагасангүй');
                }
                $redirectedTo[] = $next['path'];
                if ($status === 303 || (($status === 301 || $status === 302) && $method === 'POST')) {
                    $method = 'GET';
                    $body = null;
                }
                $url = $next['url'];
                $origin = $next['origin'];
                continue;
            }
            if ($status === 401 || $status === 403) {
                throw new SessionExpiredError('BTGT хандалт татгалзсан (401/403)');
            }
            if ($status >= 500) {
                throw new HttpError("BTGT серверийн алдаа ($status)", $status, true);
            }
            if ($status >= 400) {
                throw new HttpError("BTGT хүсэлт амжилтгүй ($status)", $status, false);
            }
            if (strlen($res['body']) > self::MAX_BODY) {
                throw new BodyTooLarge();
            }
            $this->lastStatus = $status;
            $html = mb_check_encoding($res['body'], 'UTF-8') ? $res['body'] : mb_convert_encoding($res['body'], 'UTF-8', 'UTF-8');
            return ['status' => $status, 'url' => $url, 'html' => $html, 'redirectedTo' => $redirectedTo];
        }
        throw new HttpError('Хэт олон чиглүүлэлт', null);
    }

    private function curl(string $method, string $url, array $headers, ?string $body): array
    {
        $respHeaders = [];
        $buf = '';
        $tooLarge = false;
        $ch = curl_init($url);
        $h = [];
        foreach ($headers as $k => $v) {
            $h[] = "$k: $v";
        }
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $h,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_TIMEOUT_MS => $this->env['timeoutMs'],
            CURLOPT_CONNECTTIMEOUT_MS => min(10_000, $this->env['timeoutMs']),
            CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$respHeaders) {
                $p = explode(':', $line, 2);
                if (count($p) === 2) {
                    $respHeaders[strtolower(trim($p[0]))][] = trim($p[1]);
                }
                return strlen($line);
            },
            CURLOPT_WRITEFUNCTION => function ($c, $chunk) use (&$buf, &$tooLarge) {
                if (strlen($buf) + strlen($chunk) > self::MAX_BODY) {
                    $tooLarge = true;
                    return 0; // abort
                }
                $buf .= $chunk;
                return strlen($chunk);
            },
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        curl_exec($ch);
        $errno = curl_errno($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($tooLarge) {
            throw new BodyTooLarge();
        }
        if ($errno !== 0 || $status === 0) {
            return ['status' => null, 'headers' => [], 'body' => '', 'error' => $errno === CURLE_OPERATION_TIMEDOUT ? 'timeout' : 'network'];
        }
        return ['status' => $status, 'headers' => $respHeaders, 'body' => $buf];
    }
}
