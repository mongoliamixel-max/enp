<?php

declare(strict_types=1);

namespace Tests\Unit;

use App\Auth\Passwords;
use App\Http\HttpError;
use App\Http\Router;
use App\Security\RateLimiter;
use App\Support\Clock;
use App\Support\Env;
use App\Support\Links;
use App\Support\Uuid;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class FoundationTest extends TestCase
{
    public function testDatabaseUrlParsingWithEncodedCredentials(): void
    {
        $c = Env::database('mysql://mixel_app:p%40ss%3Aw%2Frd@localhost:3307/mixel_mixel_todo');
        self::assertSame(['host' => 'localhost', 'port' => 3307, 'database' => 'mixel_mixel_todo', 'username' => 'mixel_app', 'password' => 'p@ss:w/rd'], $c);
        $this->expectException(\RuntimeException::class);
        Env::database('postgres://x@y/z');
    }

    public function testDotenvParser(): void
    {
        $v = Env::parse("# comment\nA=1\nexport B=\"two words\"\nC='single' \nD=plain # trailing comment\nbad line\nE=\n");
        self::assertSame(['A' => '1', 'B' => 'two words', 'C' => 'single', 'D' => 'plain', 'E' => ''], $v);
    }

    /** Synthetic hashes produced by bcryptjs (the Next.js app) — existing passwords keep working. */
    public function testBcryptjsHashesVerifyInPhp(): void
    {
        self::assertTrue(Passwords::verify('Synthetic-Fixture-2026', '$2b$04$t4VulRMU0tVQug22kJ7uUeCQqwFjWZFWxmNL38qeOHTgC.aP4IxW.'));
        self::assertTrue(Passwords::verify('Synthetic-Fixture-2026', '$2b$12$sh0TkhyJgIxbPYQAyVwKZe08XCuABW2bPKwkZ0BXjVsBTjtZe4tK2'));
        self::assertFalse(Passwords::verify('wrong-password', '$2b$04$t4VulRMU0tVQug22kJ7uUeCQqwFjWZFWxmNL38qeOHTgC.aP4IxW.'));
        self::assertFalse(Passwords::verify('anything', null));
        // New hashes use the $2b$ prefix (readable by bcryptjs after a rollback).
        $h = Passwords::hash('Another-pass-1', 4);
        self::assertStringStartsWith('$2b$04$', $h);
        self::assertTrue(Passwords::verify('Another-pass-1', $h));
    }

    public function testPasswordRulesAndLoginNormalisation(): void
    {
        self::assertNotNull(Passwords::validate('short'));
        self::assertNotNull(Passwords::validate('12345678901'));
        self::assertNull(Passwords::validate('Good-pass-2026'));
        self::assertSame('99112233', Passwords::normalizeLogin('+976 9911-2233'));
        self::assertSame('admin@x.mn', Passwords::normalizeLogin('  Admin@X.mn '));
    }

    public static function unsafePaths(): array
    {
        return array_map(fn ($p) => [$p], ['https://evil.example.com', '//evil.example.com', '/\\evil.example.com', '/%2F%2Fevil', '/%5cevil', 'javascript:alert(1)', '/tasks/../../etc', '/unknown', '/tasks?next=https://evil.example.com', "/tasks\n/x", "/tasks\0", '']);
    }

    #[DataProvider('unsafePaths')]
    public function testSafeAppPathRejects(string $p): void
    {
        self::assertNull(Links::safeAppPath($p));
    }

    public function testSafeAppPathAccepts(): void
    {
        foreach (['/', '/tasks', '/tasks/abc-123', '/requests?tab=inbox', '/notifications', '/account/password', '/management/notifications'] as $p) {
            self::assertSame($p, Links::safeAppPath($p));
        }
        self::assertSame('/', Links::safeNext('https://evil.example.com'));
        self::assertSame('/tasks/abc', Links::linkFor('TASK_ASSIGNED', 'TASK', 'abc'));
        self::assertSame('/requests?tab=inbox', Links::linkFor('REQUEST_NEW', 'REQUEST', 'r1'));
        self::assertSame('/tasks', Links::linkFor('TASK_ASSIGNED', 'TASK', '../x'));
    }

    public function testClockUlaanbaatarAndStorageFormat(): void
    {
        $t = Clock::ub(2026, 12, 24, 9, 30); // UB is UTC+8
        self::assertSame('2026-12-24 01:30:00.000', Clock::db($t));
        self::assertSame('2026-12-24T01:30:00.000Z', Clock::iso($t));
        self::assertSame('2026-12-24', Clock::ubDay(Clock::ub(2026, 12, 24, 0, 5)));
        self::assertSame(4, Clock::ubWeekday($t)); // Thursday
        self::assertSame('2027-01-02', Clock::addDays('2026-12-31', 2));
        self::assertFalse(Clock::isValidDay('2026-02-30'));
    }

    public function testUuidAndRouter(): void
    {
        self::assertTrue(Uuid::isValid(Uuid::v4()));
        $r = new Router();
        $r->get('/api/tasks/{id}', fn () => null);
        [, , $params] = $r->match('GET', '/api/tasks/abc');
        self::assertSame(['id' => 'abc'], $params);
        self::assertNull($r->match('GET', '/api/nope'));
        $this->expectException(HttpError::class);
        $r->match('DELETE', '/api/tasks/abc');
    }

    public function testRateLimiterFixedWindow(): void
    {
        RateLimiter::cleanup(true);
        $now = 1_000_000;
        self::assertTrue(RateLimiter::hit('k', 2, 1000, $now));
        self::assertTrue(RateLimiter::hit('k', 2, 1000, $now + 1));
        self::assertFalse(RateLimiter::hit('k', 2, 1000, $now + 2));
        self::assertTrue(RateLimiter::hit('k', 2, 1000, $now + 1001)); // new window
    }
}
