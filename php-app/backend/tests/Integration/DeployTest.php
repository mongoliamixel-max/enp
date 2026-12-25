<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Support\Compat;
use App\Support\Migrations;
use Tests\DbTestCase;

/**
 * cPanel deployment pieces: public .htaccess, standalone checker, private
 * .env.example, Compat report. Static checks — nothing is deployed.
 */
final class DeployTest extends DbTestCase
{
    private static function deploy(string $rel): string
    {
        return (string) file_get_contents(dirname(__DIR__, 3) . '/deploy/' . $rel);
    }

    public function testPublicHtaccessRoutesApiAndProtectsFiles(): void
    {
        $h = self::deploy('public/.htaccess');
        $this->assertStringContainsString('Options -Indexes', $h);
        $this->assertStringContainsString('RewriteRule ^api(/.*)?$ api/index.php [L,QSA]', $h);
        $this->assertStringContainsString('RewriteRule ^n/[^/]+/?$ api/index.php [L,QSA]', $h);
        $this->assertMatchesRegularExpression('/!-f\s+RewriteCond %\{REQUEST_FILENAME\} !-d\s+RewriteRule \^ index\.html \[L\]/', $h, 'SPA fallback');
        $this->assertStringContainsString('RewriteRule (^|/)\. - [F,L]', $h, 'dotfiles denied');
        $this->assertStringContainsString('^error_log|', $h);
        $this->assertStringContainsString("frame-ancestors 'none'", $h);
        $this->assertStringContainsString('Service-Worker-Allowed', $h);
        // directives that are invalid in .htaccess and would cause HTTP 500
        foreach (['ServerSignature', 'ServerTokens', '<Directory', '<VirtualHost'] as $bad) {
            $this->assertStringNotContainsString($bad, $h);
        }
        $this->assertStringContainsString('Require all denied', self::deploy('private/.htaccess'));
    }

    public function testCheckerAndCompatNeverExposeSecrets(): void
    {
        $c = '';
        foreach (token_get_all(self::deploy('public/enp-check.php')) as $t) { // code only, comments removed
            $c .= is_array($t) ? (in_array($t[0], [T_COMMENT, T_DOC_COMMENT], true) ? '' : $t[1]) : $t;
        }
        foreach (['phpinfo', 'getenv(\'DATABASE', '$_ENV', 'file_get_contents', 'PDO', 'print_r', 'var_dump'] as $bad) {
            $this->assertStringNotContainsString($bad, $c);
        }
        $report = Compat::report();
        $this->assertNotEmpty($report);
        $text = json_encode($report, JSON_UNESCAPED_UNICODE);
        $this->assertStringNotContainsString(\App\Support\Db::databaseName(), (string) $text);
        $this->assertStringNotContainsString(dirname(__DIR__, 2), (string) $text, 'no paths');
        foreach ($report as $r) {
            $this->assertSame(['name', 'ok', 'required'], array_keys($r));
        }
    }

    public function testEnvExampleListsEveryVariableAndNoValues(): void
    {
        $ex = self::deploy('private/.env.example');
        $used = [];
        $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(dirname(__DIR__, 2) . '/app'));
        foreach ($it as $f) {
            if ($f->isFile() && $f->getExtension() === 'php' && preg_match_all("/Env::(?:get|bool|int)\\('([A-Z0-9_]+)'/", (string) file_get_contents($f->getPathname()), $m)) {
                $used += array_flip($m[1]);
            }
        }
        foreach (array_keys($used) as $name) {
            $this->assertMatchesRegularExpression('/^#?\s*' . $name . '=/m', $ex, "$name missing from .env.example");
        }
        foreach (['TIMELY_API_KEY', 'VAPID_PRIVATE_KEY', 'BTGT_PASSWORD', 'APP_SECRET', 'BTGT_SESSION_ENCRYPTION_KEY'] as $secret) {
            $this->assertMatchesRegularExpression('/^' . $secret . '=$/m', $ex, "$secret must be empty");
        }
        $this->assertMatchesRegularExpression('/^TIMELY_MOCK=false$/m', $ex);
        $this->assertMatchesRegularExpression('/^APP_ENV=production$/m', $ex);
    }

    public function testSqlInjectionAttemptsAndUnknownRoutesAreHarmless(): void
    {
        $this->mkEmp('Админ', ['SYSTEM_ADMIN'], ['loginName' => 'admin', 'passwordHash' => \App\Auth\Passwords::hash('Admin-pass-1', 4)]);
        $this->api('GET', '/api/auth/me'); // CSRF cookie, as a browser would
        $before = (int) \App\Support\Db::value('SELECT COUNT(*) FROM employees');
        foreach (["admin' OR '1'='1", "admin'-- ", "' UNION SELECT passwordHash FROM employees -- "] as $login) {
            $r = $this->api('POST', '/api/auth/login', ['login' => $login, 'password' => "x' OR '1'='1"]);
            $this->assertContains($r->status, [400, 401, 429], $login);
            $this->assertStringNotContainsString('SQL', $r->body);
        }
        $this->assertSame($before, (int) \App\Support\Db::value('SELECT COUNT(*) FROM employees'));
        $r = $this->api('GET', '/api/does-not-exist');
        $this->assertSame(404, $r->status);
        $body = json_decode($r->body, true);
        $this->assertFalse($body['ok']);
        $this->assertArrayHasKey('code', $body['error']);
    }

    public function testShippedSqlIsNonDestructive(): void
    {
        $root = dirname(__DIR__, 4);
        $files = array_merge(
            glob(Migrations::dir() . '/*.sql') ?: [],
            [$root . '/database/database.sql', $root . '/prisma/migrations/20261223120000_btgt_sales/migration.sql', $root . '/prisma/migrations/20261224120000_pwa_push_inbox/migration.sql'],
        );
        foreach ($files as $f) {
            $sql = (string) file_get_contents($f);
            $this->assertDoesNotMatchRegularExpression('/^\s*(DROP|TRUNCATE|DELETE\s+FROM|UPDATE\s+\S+\s+SET|CREATE\s+DATABASE|CREATE\s+USER|GRANT)\b/im', $sql, basename($f));
        }
    }
}
