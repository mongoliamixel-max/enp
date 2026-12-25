<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Support\Db;
use App\Support\Env;
use Tests\DbTestCase;

/** cPanel Git deployment: .env lookup/parsing, .htaccess routing, first administrator. */
final class CpanelTest extends DbTestCase
{
    public function testEnvParserHandlesHandWrittenFiles(): void
    {
        // Cyrillic "х" contains byte 0x85, which must not end a line
        $env = Env::parse("\xEF\xBB\xBFAPP_ENV=production\r\n# тохиргоох APP_ENV=broken\r\nNAME=\"Ирц хянах\"\r\nPW='a\\\$b#c'\nURL=mysql://u:p%40x@localhost:3306/db?connection_limit=5 # тайлбар\n");
        $this->assertSame(['APP_ENV' => 'production', 'NAME' => 'Ирц хянах', 'PW' => 'a$b#c', 'URL' => 'mysql://u:p%40x@localhost:3306/db?connection_limit=5'], $env);
        $this->assertSame(['host' => 'localhost', 'port' => 3306, 'database' => 'db', 'username' => 'u', 'password' => 'p@x'], Env::database($env['URL']));
    }

    public function testEnvLookupOrderOnCpanel(): void
    {
        $home = str_replace('\\', '/', sys_get_temp_dir()) . '/mixel-env-' . bin2hex(random_bytes(4));
        mkdir("$home/enp-private/backend", 0700, true);
        $this->assertSame(["$home/repositories/enp/.env", "$home/enp-private/.env", "$home/enp-private/backend/.env"], Env::candidates("$home/enp-private/backend"));
        file_put_contents("$home/enp-private/env-path", "/srv/other/.env\n");
        $this->assertSame('/srv/other/.env', Env::candidates("$home/enp-private/backend")[0]);
        foreach (Env::candidates("$home/enp-private/backend") as $c) {
            $this->assertStringNotContainsString('enp.mn', $c);
        }
    }

    public function testNextEnvWithoutAppEnvIsStillProduction(): void
    {
        $old = [Env::get('APP_ENV'), Env::get('APP_URL')];
        try {
            Env::set('APP_ENV', null);
            Env::set('APP_URL', 'https://enp.mn');
            $this->assertTrue(Env::isProduction());
            Env::set('APP_URL', 'http://localhost:8000');
            $this->assertFalse(Env::isProduction());
        } finally {
            Env::set('APP_ENV', $old[0]);
            Env::set('APP_URL', $old[1]);
        }
    }

    /** Minimal mod_rewrite: evaluates the shipped rules in order, as Apache does per directory. */
    private static function route(string $path, bool $https, array $files): string
    {
        $rules = (string) file_get_contents(dirname(__DIR__, 3) . '/deploy/public/.htaccess');
        $url = ltrim($path, '/');
        for ($pass = 0; $pass < 5; $pass++) {
            $conds = true;
            $changed = false;
            foreach (explode("\n", $rules) as $line) {
                $line = trim($line);
                if (preg_match('/^RewriteCond (\S+) (\S+)$/', $line, $m)) {
                    $value = strtr($m[1], ['%{HTTPS}' => $https ? 'on' : 'off', '%{HTTP:X-Forwarded-Proto}' => '', '%{HTTP_HOST}' => 'enp.mn', '%{REQUEST_URI}' => '/' . $url, '%{REQUEST_FILENAME}' => $url]);
                    $conds = $conds && match (true) {
                        $m[2] === '!-f' => !in_array($value, $files, true),
                        $m[2] === '!-d' => $value !== '' && !array_filter($files, fn ($f) => str_starts_with($f, rtrim($value, '/') . '/')),
                        str_starts_with($m[2], '!=') => $value !== substr($m[2], 2),
                        str_starts_with($m[2], '!') => !preg_match('~' . substr($m[2], 1) . '~', $value),
                        default => throw new \LogicException("unknown condition $line"),
                    };
                } elseif (preg_match('/^RewriteRule (\S+) (\S+) \[([^\]]+)\]$/', $line, $m)) {
                    $hit = $conds && preg_match('~' . $m[1] . '~', $url);
                    $conds = true;
                    if (!$hit) {
                        continue;
                    }
                    $flags = explode(',', $m[3]);
                    if (in_array('F', $flags, true)) {
                        return '403';
                    }
                    if (in_array('R=301', $flags, true)) {
                        return '301 ' . strtr($m[2], ['%{HTTP_HOST}' => 'enp.mn', '%{REQUEST_URI}' => '/' . $url]);
                    }
                    if ($m[2] !== '-' && $m[2] !== $url) {
                        $url = $m[2];
                        $changed = true;
                    }
                    break;
                }
            }
            if (!$changed) {
                break;
            }
        }
        return $url === '' ? 'index.html' : (in_array($url, $files, true) ? $url : '404');
    }

    public function testHtaccessRoutesEveryRealUrl(): void
    {
        $files = ['index.html', 'sw.js', 'manifest.webmanifest', 'offline.html', 'api/index.php', 'assets/app-1.js', 'icons/icon-192.png', '.well-known/acme-challenge/token', '.htaccess'];
        $expect = [
            '/' => 'index.html', '/login' => 'index.html', '/tasks/abc/edit' => 'index.html', '/management/notifications/history' => 'index.html',
            '/management/sales-analytics/invoices/1' => 'index.html', '/api/auth/me' => 'api/index.php', '/api' => 'api/index.php',
            '/api/management/sales-analytics/export' => 'api/index.php', '/n/2f9c' => 'api/index.php', '/notifications' => 'index.html',
            '/admin/users' => '301 /management', '/sw.js' => 'sw.js', '/assets/app-1.js' => 'assets/app-1.js', '/assets/old.js' => '404',
            '/.env' => '403', '/.git/config' => '403', '/x/.env' => '403', '/.cpanel.yml' => '403', '/shell.php' => '403',
        ];
        foreach ($expect as $url => $want) {
            $this->assertSame($want, self::route($url, true, $files), $url);
        }
        // AutoSSL validation: plain HTTP, served as is, a missing token is a plain 404
        $this->assertSame('.well-known/acme-challenge/token', self::route('/.well-known/acme-challenge/token', false, $files));
        $this->assertSame('404', self::route('/.well-known/pki-validation/none.txt', false, $files));
        $this->assertSame('404', self::route('/0123456789ABCDEF0123456789ABCDEF.txt', false, $files));
        $this->assertSame('301 https://enp.mn/tasks', self::route('/tasks', false, $files));
    }

    private static function cron(string $script, string ...$args): array
    {
        $env = ['DATABASE_URL' => (string) (getenv('TEST_DATABASE_URL') ?: getenv('DATABASE_URL')), 'APP_SECRET' => str_repeat('s', 40), 'APP_URL' => 'https://enp.mn'];
        $p = proc_open([PHP_BINARY, dirname(__DIR__, 2) . "/cron/$script", ...$args], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, $env + getenv());
        $out = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]);
        return [proc_close($p), $out];
    }

    public function testFirstAdministratorCanBeCreatedOnceWithoutTerminal(): void
    {
        $this->assertStringEndsWith('_test', Db::databaseName());
        [$code, $out] = self::cron('create-admin.php', 'Овог', 'Нэр');
        $this->assertSame(0, $code, $out);
        $this->assertMatchesRegularExpression('/[A-Z2-9]{4}-[A-Z2-9]{4}/', $out);
        $this->assertStringContainsString('https://enp.mn/activate', $out);
        $this->assertSame(3, (int) Db::value("SELECT COUNT(*) FROM employee_roles er JOIN employees e ON e.id = er.employeeId WHERE e.fullName = 'Овог Нэр'"));
        [$code] = self::cron('create-admin.php', 'Өөр', 'Хүн');
        $this->assertSame(4, $code, 'refuses while an administrator exists');
        $this->assertSame(1, (int) Db::value('SELECT COUNT(*) FROM employees'));
    }

    public function testCpanelYmlAndGitRules(): void
    {
        $root = dirname(__DIR__, 4);
        $yml = (string) file_get_contents("$root/.cpanel.yml");
        $this->assertMatchesRegularExpression('/^deployment:\n  tasks:\n(    - .+\n)+$/m', $yml);
        $this->assertStringNotContainsString("\r", $yml . file_get_contents("$root/cpanel/deploy.sh"));
        $this->assertStringNotContainsString("\t", $yml);
        $this->assertMatchesRegularExpression('/^\.env$/m', (string) file_get_contents("$root/.gitignore"));
    }
}
