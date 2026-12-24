<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Auth\Passwords;
use App\Auth\Sessions;
use App\Support\Clock;
use App\Support\Db;
use Tests\DbTestCase;

/** Port of tests/auth.test.ts (login part) + PHP-specific CSRF / session compatibility. */
final class AuthTest extends DbTestCase
{
    private function user(string $login = 'bold', string $pw = 'Good-pass-2026', array $roles = []): string
    {
        return $this->mkEmp('Болд', $roles, ['loginName' => $login, 'passwordHash' => Passwords::hash($pw, 4)]);
    }

    public function testLoginRequiresPasswordAndSetsHttpOnlySession(): void
    {
        $this->user();
        $this->api('GET', '/api/auth/me');
        self::assertArrayHasKey('mixel_csrf', $this->jar);
        self::assertSame(400, $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => ''])->status);
        self::assertSame(400, $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'wrong-pass'])->status);
        $res = $this->api('POST', '/api/auth/login', ['login' => 'BOLD', 'password' => 'Good-pass-2026', 'next' => 'https://evil.example.com']);
        self::assertSame(200, $res->status);
        self::assertSame('/', $res->data()['data']['next']); // open redirect blocked
        $cookie = implode("\n", $res->cookies);
        self::assertStringContainsString('mixel_session=', $cookie);
        self::assertMatchesRegularExpression('/mixel_session=[^;]+;.*HttpOnly/', $cookie);
        $me = $this->api('GET', '/api/auth/me')->data();
        self::assertSame('Болд', $me['data']['user']['fullName']);
        self::assertSame(1, (int) Db::value("SELECT COUNT(*) FROM audit_logs WHERE action = 'LOGIN'"));
    }

    public function testCsrfAndOriginAreEnforced(): void
    {
        $this->user();
        $this->api('GET', '/api/auth/me');
        self::assertSame('CSRF', $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'Good-pass-2026'], csrf: false)->data()['error']['code']);
        $bad = $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'Good-pass-2026'], headers: ['origin' => 'https://evil.example.com']);
        self::assertSame('BAD_ORIGIN', $bad->data()['error']['code']);
    }

    public function testLockoutAfterFiveFailuresAndInactiveDenied(): void
    {
        $id = $this->user();
        $this->api('GET', '/api/auth/me');
        for ($i = 0; $i < 5; $i++) {
            $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'wrong-pass']);
        }
        $r = $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'Good-pass-2026']);
        self::assertStringContainsString('15 минут', $r->data()['error']['message']);
        Db::update('employees', ['lockedUntil' => null, 'isActive' => 0], ['id' => $id]);
        $r = $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'Good-pass-2026']);
        self::assertStringContainsString('хаагдсан', $r->data()['error']['message']);
    }

    /** A session created by the Next.js app (same token scheme) is accepted by PHP. */
    public function testExistingNextJsSessionStaysValid(): void
    {
        $id = $this->user();
        $token = 'nodeStyleToken_' . bin2hex(random_bytes(16));
        Db::insert('sessions', ['tokenHash' => hash('sha256', $token), 'employeeId' => $id, 'expiresAt' => Clock::db(Clock::now()->modify('+1 day')), 'lastSeenAt' => Clock::db(), 'createdAt' => Clock::db()]);
        $this->jar[Sessions::COOKIE] = $token;
        self::assertSame($id, $this->api('GET', '/api/auth/me')->data()['data']['user']['id']);
        // idle for 8 days → rejected
        Db::run('UPDATE sessions SET lastSeenAt = ?', [Clock::db(Clock::now()->modify('-8 days'))]);
        self::assertNull($this->api('GET', '/api/auth/me')->data()['data']['user']);
    }

    public function testForcedPasswordChangeGateAndChange(): void
    {
        $id = $this->user();
        $this->api('GET', '/api/auth/me');
        $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'Good-pass-2026']);
        $other = Sessions::create($id, 'other device');
        Db::update('employees', ['mustChangePassword' => 1], ['id' => $id]);
        // Any normal endpoint is blocked … (logout is allowed)
        $blocked = $this->api('POST', '/api/account/password', ['current' => 'wrong', 'password' => 'x', 'confirm' => 'x']);
        self::assertSame(400, $blocked->status); // reachable, but wrong current password
        $ok = $this->api('POST', '/api/account/password', ['current' => 'Good-pass-2026', 'password' => 'Shine-nuuts-2026', 'confirm' => 'Shine-nuuts-2026']);
        self::assertSame(200, $ok->status, (string) $ok->body);
        $row = Db::one('SELECT passwordHash, mustChangePassword FROM employees WHERE id = ?', [$id]);
        self::assertSame(0, (int) $row['mustChangePassword']);
        self::assertStringStartsWith('$2b$', $row['passwordHash']);
        self::assertNull(Db::one('SELECT id FROM sessions WHERE id = ?', [$other['id']]), 'other sessions are signed out');
        self::assertNotNull($this->api('GET', '/api/auth/me')->data()['data']['user'], 'current session stays');
        $same = $this->api('POST', '/api/account/password', ['current' => 'Shine-nuuts-2026', 'password' => 'Shine-nuuts-2026', 'confirm' => 'Shine-nuuts-2026']);
        self::assertStringContainsString('өөр', $same->data()['error']['message']);
    }

    public function testLogoutDeletesSessionAndRevokesItsPushDevices(): void
    {
        $id = $this->user();
        $this->api('GET', '/api/auth/me');
        $this->api('POST', '/api/auth/login', ['login' => 'bold', 'password' => 'Good-pass-2026']);
        $sid = Db::value('SELECT id FROM sessions WHERE employeeId = ?', [$id]);
        Db::insert('push_subscriptions', ['employeeId' => $id, 'sessionId' => $sid, 'endpointHash' => hash('sha256', 'e1'), 'endpoint' => 'https://fcm.googleapis.com/fcm/send/e1', 'p256dh' => 'k', 'auth' => 'a', 'isActive' => 1, 'lastSeenAt' => Clock::db(), 'createdAt' => Clock::db(), 'updatedAt' => Clock::db()]);
        self::assertSame(200, $this->api('POST', '/api/auth/logout')->status);
        self::assertSame(0, (int) Db::value('SELECT COUNT(*) FROM sessions'));
        self::assertSame(0, (int) Db::value('SELECT COUNT(*) FROM push_subscriptions WHERE isActive = 1'));
        self::assertSame(401, $this->api('POST', '/api/account/password', [])->status);
    }
}
