<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Clock;
use App\Support\Db;

/**
 * BTGT session + read-only page access (src/server/btgt/client.ts).
 * CAPTCHA / MFA are never bypassed. The cookie jar is persisted only
 * encrypted (btgt_connection.sessionData).
 */
class Client implements Source
{
    public const SHIPMENT_LIST_PATH = '/index.php/home/index/ClosedOrderList';

    public Http $http;
    private bool $loggedIn = false;

    public function __construct(private ?array $env = null, ?CookieJar $jar = null, private bool $persist = true)
    {
        $this->env ??= Config::env();
        $this->http = new Http($this->env, $jar);
        if ($jar) {
            $this->loggedIn = true;
        }
    }

    public function requests(): int
    {
        return $this->http->requests;
    }

    /** Log in with the configured account. Never logs the password or cookies. */
    public function login(): void
    {
        $env = $this->env;
        $missing = Config::missing($env);
        if ($missing) {
            throw new ConfigError('BTGT тохиргоо дутуу: ' . implode(', ', $missing));
        }
        $this->loggedIn = false;
        $this->http->jar = new CookieJar();
        $manualAjax = $env['loginMode'] === 'ajax-json';
        $page = $this->http->request((!$manualAjax && $env['loginUrl'] !== '') ? $env['loginUrl'] : $env['loginPageUrl'], ['purpose' => 'login']);
        $this->rejectChallenge($page['html']);
        $form = Parse::loginForm($page['html']);
        $ajax = $manualAjax || ($form['ajax'] ?? false);
        if (!$form && $env['loginUrl'] === '') {
            throw new LoginError('Нэвтрэх форм олдсонгүй. BTGT_LOGIN_URL тохируулна уу.');
        }
        if ($form && !$ajax && $form['method'] !== 'post') {
            throw new LoginError('Нууц үгийг зөвхөн POST хүсэлтээр илгээнэ.');
        }
        $user = $env['usernameOverride'] ? $env['usernameField'] : (($form['username'] ?? null) ?: $env['usernameField']);
        $pass = $env['passwordOverride'] ? $env['passwordField'] : (($form['password'] ?? null) ?: $env['passwordField']);
        $unknownUser = $env['usernameOverride'] && !empty($form['username']) && !in_array($user, $form['usernameNames'], true);
        $wrongPassword = $env['passwordOverride'] && !empty($form['password']) && $form['password'] !== $pass;
        if ($user === $pass || (!$ajax && ($unknownUser || $wrongPassword))) {
            throw new LoginError('Нэвтрэх формын талбарын нэр таарахгүй байна.', $form['inputNames'] ?? []);
        }
        $action = ($manualAjax && $env['loginUrl'] !== '') ? $env['loginUrl'] : (trim((string) ($form['action'] ?? '')) ?: $page['url']);
        try {
            $endpoint = Urls::resolve($action, $page['url']);
        } catch (\Throwable) {
            throw new LoginError('Нэвтрэх хаяг буруу байна.');
        }
        $res = $this->http->request($endpoint, [
            'method' => 'POST', 'purpose' => 'login', 'ajax' => (bool) $ajax, 'referer' => $page['url'], 'csrfHeader' => $form['csrfHeader'] ?? null,
            'form' => array_merge($form['fields'] ?? [], [$user => $env['username'], $pass => $env['password']]),
        ]);
        $this->rejectChallenge($res['html']);
        if ($ajax || str_starts_with(trim($res['html']), '{')) {
            $data = json_decode($res['html'], true);
            if (!is_array($data)) {
                throw new LoginError('BTGT нэвтрэх хариу JSON биш байна.');
            }
            if (!in_array($data['success'] ?? null, [1, true, '1'], true)) {
                throw new LoginError('BTGT нэвтрэлт амжилтгүй.');
            }
            if (is_string($data['url'] ?? null) && preg_match('#^[A-Za-z0-9_/-]{1,200}$#', $data['url'])) {
                $landing = $this->http->request('/index.php/' . ltrim($data['url'], '/'), ['purpose' => 'login']);
                $this->rejectChallenge($landing['html']);
            }
        } elseif (Parse::looksLikeLoginPage($res['html'])) {
            throw new LoginError('BTGT нэвтрэлт амжилтгүй.');
        }
        $verified = $this->http->request(self::SHIPMENT_LIST_PATH);
        $this->rejectChallenge($verified['html']);
        if (Parse::looksLikeLoginPage($verified['html'])) {
            throw new LoginError('BTGT нэвтрэлт баталгаажаагүй.');
        }
        Parse::shipmentList($verified['html'], $env);
        if ($this->persist) {
            self::saveSession($this->http->jar, $env);
        }
        $this->loggedIn = true;
    }

    private function rejectChallenge(string $html): void
    {
        $c = Parse::loginChallenge($html);
        if ($c) {
            throw new LoginError("BTGT $c шаардаж байна. Автоматаар нэвтрэхгүй.");
        }
    }

    public function ensureSession(): void
    {
        if ($this->loggedIn) {
            return;
        }
        if ($this->persist) {
            $jar = self::loadSession($this->env);
            if ($jar) {
                $this->http->jar = $jar;
                $this->loggedIn = true;
                return;
            }
        }
        $this->login();
    }

    /** Run one request; on an expired session log in again ONCE and retry. */
    private function withSession(callable $fn): mixed
    {
        $this->ensureSession();
        try {
            return $fn();
        } catch (SessionExpiredError) {
            $this->loggedIn = false;
            $this->login();
            return $fn();
        }
    }

    private function checked(string $html): string
    {
        $this->rejectChallenge($html);
        if (Parse::looksLikeLoginPage($html)) {
            throw new SessionExpiredError();
        }
        return $html;
    }

    public function customerOrders(string $from, string $to): array
    {
        return $this->withSession(function () use ($from, $to) {
            $page = $this->checked($this->http->request(Urls::CUSTOMER_ORDERS_PATH)['html']);
            $search = Parse::customerOrderForm($page);
            if ($from === $search['searchdate'] && $to === $search['searchdate2']) {
                return Parse::customerOrders($page);
            }
            $result = $this->http->request(Urls::CUSTOMER_ORDERS_PATH, ['method' => 'POST', 'form' => array_merge($search, ['searchdate' => $from, 'searchdate2' => $to])]);
            $html = $this->checked($result['html']);
            $applied = Parse::customerOrderForm($html);
            if ($applied['searchdate'] !== $from || $applied['searchdate2'] !== $to) {
                throw new LoginError('GPS.mn сонгосон хугацааг баталгаажуулсангүй.');
            }
            return Parse::customerOrders($html);
        });
    }

    public function shipmentList(string $from, string $to): string
    {
        return $this->withSession(fn () => $this->checked($this->http->request(self::SHIPMENT_LIST_PATH, [
            'method' => 'POST', 'form' => ['searchdate' => $from, 'searchdate2' => $to, 'closeId' => '0', 'search' => 'Хайх'],
        ])['html']));
    }

    public function page(string $path): string
    {
        return $this->withSession(fn () => $this->checked($this->http->request($path)['html']));
    }

    /** Feasibility study: GET a verified read page or an admin-verified study page. */
    public function explorePage(string $path): array
    {
        return $this->withSession(function () use ($path) {
            $r = $this->http->request($path, ['purpose' => 'explore']);
            return ['html' => $this->checked($r['html']), 'url' => $r['url'], 'status' => $r['status']];
        });
    }

    // ------------------------------------------------------------ encrypted session storage

    private static function upsertConnection(array $data): void
    {
        $data['updatedAt'] = Clock::db();
        if (Db::value("SELECT id FROM btgt_connection WHERE id = 'default'")) {
            Db::update('btgt_connection', $data, ['id' => 'default']);
        } else {
            Db::insert('btgt_connection', ['id' => 'default'] + $data);
        }
    }

    public static function saveSession(CookieJar $jar, ?array $env = null): void
    {
        $env ??= Config::env();
        $data = ['status' => 'CONNECTED', 'lastLoginAt' => Clock::db(), 'lastError' => null];
        if (strlen($env['sessionKey']) >= 16) {
            $exp = $jar->earliestExpiry();
            $data['sessionData'] = Crypto::encrypt(json_encode(['v' => 2, 'cookies' => $jar->toArray()], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $env['sessionKey']);
            $data['sessionExpiresAt'] = $exp ? gmdate('Y-m-d H:i:s', $exp) . '.000' : null;
        } else {
            $data['sessionData'] = null;
            $data['sessionExpiresAt'] = null;
        }
        self::upsertConnection($data);
    }

    public static function loadSession(?array $env = null): ?CookieJar
    {
        $env ??= Config::env();
        if (strlen($env['sessionKey']) < 16) {
            return null;
        }
        $c = Db::one("SELECT status, sessionData, sessionExpiresAt FROM btgt_connection WHERE id = 'default'");
        if (!$c || !$c['sessionData'] || $c['status'] === 'DISCONNECTED') {
            return null;
        }
        if ($c['sessionExpiresAt'] && Clock::fromDb($c['sessionExpiresAt']) <= Clock::now()) {
            return null;
        }
        $plain = Crypto::decrypt($c['sessionData'], $env['sessionKey']);
        $data = $plain !== null ? json_decode($plain, true) : null;
        return is_array($data) && is_array($data['cookies'] ?? null) ? CookieJar::fromArray($data['cookies']) : null;
    }

    public static function clearSession(string $status = 'DISCONNECTED', ?string $error = null): void
    {
        self::upsertConnection(['status' => $status, 'sessionData' => null, 'sessionExpiresAt' => null, 'lastError' => $error]);
    }
}
