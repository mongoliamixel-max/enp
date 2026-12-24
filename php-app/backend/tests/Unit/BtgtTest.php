<?php

declare(strict_types=1);

namespace Tests\Unit;

use App\Btgt\Classify;
use App\Btgt\Client;
use App\Btgt\Config;
use App\Btgt\CookieJar;
use App\Btgt\Crypto;
use App\Btgt\Decimal;
use App\Btgt\Explorer;
use App\Btgt\Export;
use App\Btgt\Http;
use App\Btgt\LoginError;
use App\Btgt\Numbers;
use App\Btgt\Parse;
use App\Btgt\RateLimitError;
use App\Btgt\SessionExpiredError;
use App\Btgt\Sync;
use App\Btgt\UrlError;
use App\Btgt\Urls;
use App\Support\Env;
use PHPUnit\Framework\TestCase;

/** Ports of tests/btgt-parse.test.ts (sanitized fixtures; no real BTGT request is ever made). */
final class BtgtTest extends TestCase
{
    private static function fx(string $name): string
    {
        return (string) file_get_contents(__DIR__ . '/../fixtures/btgt/' . $name);
    }

    protected function setUp(): void
    {
        foreach ([
            'BTGT_BASE_URL' => 'https://app.gps.mn', 'BTGT_ALLOWED_HOSTS' => '', 'BTGT_USERNAME' => 'test-user', 'BTGT_PASSWORD' => 'test-pass-secret',
            'BTGT_LOGIN_URL' => '/index.php/home/login', 'BTGT_USERNAME_FIELD' => 'user_name', 'BTGT_PASSWORD_FIELD' => 'user_pass',
            'BTGT_REQUEST_DELAY_MS' => '0', 'BTGT_SESSION_ENCRYPTION_KEY' => 'test-only-session-key', 'BTGT_LOGIN_MODE' => null, 'BTGT_LOGIN_PAGE_URL' => null,
        ] as $k => $v) {
            Env::set($k, $v);
        }
        Http::$transport = null;
    }

    protected function tearDown(): void
    {
        Http::$transport = null;
    }

    private function automatic(): array
    {
        Env::set('BTGT_LOGIN_URL', null);
        Env::set('BTGT_USERNAME_FIELD', null);
        Env::set('BTGT_PASSWORD_FIELD', null);
        return Config::env();
    }

    /** Tiny fake BTGT server. @param array<string,callable> $routes "METHOD /path" => fn(): [status, headers, body] */
    private function fake(array $routes): \ArrayObject
    {
        $calls = new \ArrayObject();
        Http::$transport = function (string $method, string $url, array $headers, ?string $body) use ($routes, $calls) {
            $path = parse_url($url, PHP_URL_PATH) ?: '/';
            $calls[] = ['url' => $path, 'method' => $method, 'cookie' => $headers['Cookie'] ?? '', 'ajax' => $headers['X-Requested-With'] ?? null, 'origin' => $headers['Origin'] ?? null, 'body' => (string) $body];
            $r = $routes["$method $path"] ?? null;
            if (!$r) {
                return ['status' => 404, 'headers' => [], 'body' => 'not found'];
            }
            [$status, $h, $b] = $r() + [200, [], ''];
            $hh = [];
            foreach ($h as $k => $v) {
                $hh[strtolower($k)] = (array) $v;
            }
            return ['status' => $status, 'headers' => $hh, 'body' => $b];
        };
        return $calls;
    }

    public function testDecimalArithmetic(): void
    {
        $this->assertSame('0.3', Decimal::add('0.1', '0.2'));
        $this->assertSame('-4.5', Decimal::add('1.5', '-6'));
        $this->assertSame('16800', Decimal::mul('4200', '4'));
        $this->assertSame('102400', Decimal::sum(['50000', '52400', null]));
        $this->assertTrue(Decimal::eq('14.000', '14'));
        $this->assertSame('0', Decimal::add('5', '-5'));
    }

    public function testNumbers(): void
    {
        $this->assertSame('102400', Numbers::parseAmount('102,400'));
        $this->assertSame('1234567', Numbers::parseAmount('1,234,567'));
        $this->assertSame('1234.5', Numbers::parseAmount('1 234.50 ₮'));
        $this->assertSame('12.5', Numbers::parseAmount('12,5'));
        $this->assertSame('1234.75', Numbers::parseAmount('1,234.75'));
        $this->assertSame('-5000', Numbers::parseAmount('-5,000'));
        $this->assertSame('-300', Numbers::parseAmount('(300)'));
        $this->assertNull(Numbers::parseAmount(''));
        $this->assertNull(Numbers::parseAmount('—'));
        $this->assertNull(Numbers::parseAmount('abc'));
        $this->assertSame('0', Numbers::parseQty(''));
        $this->assertSame('0.1', Numbers::parseAmount('0.1'));
        $this->assertSame('2026-12-20 10:30:00.000', Parse::parseUbDateTime('2026-12-20 18:30:00'));
        $this->assertNull(Parse::parseUbDateTime('буруу'));
    }

    public function testInvoice(): void
    {
        $inv = Parse::invoice(self::fx('invoice.html'));
        $this->assertCount(6, $inv['lines']);
        $this->assertSame('14', $inv['totalQty']);
        $this->assertSame('102400', $inv['totalAmount']);
        $this->assertSame('14', $inv['printedQty']);
        $this->assertSame('102400', $inv['printedAmount']);
        $this->assertSame([], $inv['warnings']);
        $this->assertCount(6, array_unique(array_column($inv['lines'], 'productCode')));
        $water = array_values(array_filter($inv['lines'], fn ($l) => $l['productCode'] === 'P-1004'))[0];
        $this->assertSame(['4', '1', '0', '4', '4200', '16800'], [$water['packageSize'], $water['boxQty'], $water['looseQty'], $water['totalQty'], $water['unitPrice'], $water['lineTotal']]);
        $this->assertSame('ТЕСТ-000123', $inv['invoiceNumber']);
        $this->assertSame('Бэлэн', $inv['paymentMethod']);
        $this->assertSame('Тест дэлгүүр №1', $inv['customerName']);
        $this->assertSame('Жишээ Дистрибьюшн ХХК', $inv['organization']);
        $this->assertSame('Тест Борлуулагч', $inv['deliveryPerson']);
        $this->assertSame('2026-12-20 02:42:05.000', $inv['invoiceAt']);
        $by = array_column($inv['lines'], 'barcode', 'productCode');
        $this->assertSame('4900000000017', $by['P-1001']);
        $this->assertNull($by['P-1003']);
        // #print2x is never canonical
        $doubled = str_replace('<div id="print2x">', '<div id="print1x-copy">', self::fx('invoice.html'));
        $this->assertSame('14', Parse::invoice($doubled)['totalQty']);
        try {
            Parse::invoice(str_replace('id="print1x"', 'id="other"', self::fx('invoice.html')));
            $this->fail('expected ParseError');
        } catch (\App\Btgt\ParseError $e) {
            $this->assertStringContainsString('print1x', $e->getMessage());
        }
        $bad = str_replace("<td>102,400</td></tr>\n    </table>", "<td>999,999</td></tr>\n    </table>", self::fx('invoice.html'));
        $this->assertMatchesRegularExpression('/зөрүүтэй/u', implode(' ', Parse::invoice($bad)['warnings']));
    }

    public function testShipmentListAndOrders(): void
    {
        $rows = Parse::shipmentList(self::fx('closed-order-list.html'));
        $this->assertCount(2, $rows);
        $expect = ['externalId' => '5001', 'sourceSalesId' => '77', 'salesperson' => 'Тест Борлуулагч', 'shipDate' => '2026-12-20', 'orderAmount' => '1250000', 'ton' => '0.85',
            'boxQty' => '40', 'productQty' => '480', 'deliveryAmount' => '1180500', 'branch' => 'Төв салбар', 'closingEmployee' => 'Тест Хаагч', 'distributor' => 'Жишээ Дистрибьюшн',
            'driver' => 'Тест Жолооч', 'locked' => true, 'detailPath' => '/index.php/home/index/ShopClosedOrderList/5001/77', 'closedAt' => '2026-12-20 10:30:00.000'];
        foreach ($expect as $k => $v) {
            $this->assertSame($v, $rows[0][$k], $k);
        }
        $all = implode(' ', array_merge(...array_map(fn ($r) => array_column($r['links'], 'path'), $rows)));
        $this->assertDoesNotMatchRegularExpression('/lock|unlock|evil/i', $all);
        $this->assertSame(['жагсаалт'], array_column($rows[0]['links'], 'type'));
        $this->expectExceptionMessageMatches('/closeList/');
        Parse::shipmentList('<html><body>Нэвтэрнэ үү</body></html>');
    }

    public function testShopOrders(): void
    {
        $rows = Parse::shipmentOrders(self::fx('shop-closed-order-list.html'));
        $this->assertCount(2, $rows);
        $expect = ['externalId' => '900001', 'orderDate' => '2026-12-20', 'invoiceNumber' => 'ТЕСТ-000123', 'customerCode' => 'C-001', 'customerName' => 'Тест дэлгүүр №1',
            'orderTaker' => 'Тест ХТ', 'deliveryPerson' => 'Тест Борлуулагч', 'paymentMethod' => 'Бэлэн', 'orderAmount' => '102400', 'deliveredAmount' => '102400', 'returnAmount' => '0',
            'viewPath' => '/index.php/shop/index/ViewOrder/900001/2026-12-20'];
        foreach ($expect as $k => $v) {
            $this->assertSame($v, $rows[0][$k], $k);
        }
        $this->assertSame(['50000', '45000', '5000'], [$rows[1]['orderAmount'], $rows[1]['deliveredAmount'], $rows[1]['returnAmount']]);
    }

    public function testUrlGuard(): void
    {
        $this->assertSame('https://app.gps.mn/index.php/home/index/ClosedOrderList', Urls::safeUrl('/index.php/home/index/ClosedOrderList')['url']);
        foreach ([
            'http://app.gps.mn/index.php/home/index/ClosedOrderList', 'https://evil.example.com/index.php/home/index/ClosedOrderList',
            'https://app.gps.mn.evil.com/index.php/shop/index/ViewOrder/1/2026-01-01', 'https://user:pw@app.gps.mn/index.php/shop/index/ViewOrder/1/2026-01-01',
            '/index.php/home/index/lockList/1', '/index.php/home/index/unlockList/1', '/index.php/shop/index/deleteOrder/1', '/index.php/shop/index/ViewOrder/../../admin',
            'https://app.gps.mn:8443/index.php/shop/index/ViewOrder/1/2026-01-01',
        ] as $bad) {
            try {
                Urls::safeUrl($bad);
                $this->fail("allowed: $bad");
            } catch (UrlError) {
                $this->addToAssertionCount(1);
            }
        }
        $this->assertNull(Urls::toStoredPath('javascript:alert(1)'));
        $this->assertSame('/index.php/shop/index/ViewOrder/5/2026-12-20?x=1', Urls::toStoredPath('/index.php/shop/index/ViewOrder/5/2026-12-20?x=1#frag'));
    }

    public function testWritesBlockedAndPostNotReplayed(): void
    {
        $path = '/index.php/home/index/ClosedOrderList';
        $calls = $this->fake(["POST $path" => fn () => [307, ['Location' => $path], '']]);
        $client = new Client(Config::env(), new CookieJar(), false);
        try {
            $client->http->request($path, ['method' => 'POST', 'form' => ['save' => '1']]);
            $this->fail('write allowed');
        } catch (UrlError) {
        }
        $this->assertCount(0, $calls);
        try {
            $client->shipmentList('2026-12-22', '2026-12-22');
            $this->fail('redirect followed');
        } catch (UrlError $e) {
            $this->assertMatchesRegularExpression('/Чиглүүлэлтийг/u', $e->getMessage());
        }
        $this->assertCount(1, $calls);
    }

    public function testDiscoversRedirectedFormAndSendsOnlyLoginButton(): void
    {
        $env = $this->automatic();
        $this->assertSame(['username', 'password'], [$env['usernameField'], $env['passwordField']]);
        $calls = $this->fake([
            'GET /' => fn () => [302, ['Location' => '/account/start'], ''],
            'GET /account/start' => fn () => [200, [], '<form><input name="search"></form>
                <form method="POST" action="check"><input type="hidden" name="_csrf" value="abc">
                <input name="email" type="email"><input type="password" name="secret">
                <button name="op" value="reset">Reset</button><button name="op" value="login">Login</button></form>'],
            'POST /account/check' => fn () => [200, [], 'ok'],
            'GET /index.php/home/index/ClosedOrderList' => fn () => [200, [], self::fx('closed-order-list.html')],
        ]);
        (new Client($env, null, false))->login();
        parse_str($calls[2]['body'], $sent);
        $this->assertEquals(['_csrf' => 'abc', 'email' => 'test-user', 'secret' => 'test-pass-secret', 'op' => 'login'], $sent);
    }

    public function testRecognizesStandaloneInputsAndAjaxPayload(): void
    {
        $calls = $this->fake([
            'GET /' => fn () => [200, [], "<input name=username><input type=password name=password>
                <script>var status_page = '/index.php/ajax/index/login';
                \$.post(status_page ,{u:user,p:pass,a:alogin}, callback)</script>"],
            'POST /index.php/ajax/index/login' => fn () => [200, [], '{"success":1}'],
            'GET /index.php/home/index/ClosedOrderList' => fn () => [200, [], self::fx('closed-order-list.html')],
        ]);
        (new Client($this->automatic(), null, false))->login();
        $this->assertSame('XMLHttpRequest', $calls[1]['ajax']);
        $this->assertSame('https://app.gps.mn', $calls[1]['origin']);
        $this->assertSame('a=&u=test-user&p=test-pass-secret', $calls[1]['body']);
    }

    public function testRejectsGeneric200AfterLoginAndUnsafeForms(): void
    {
        $this->fake([
            'GET /' => fn () => [200, [], self::fx('login.html')],
            'POST /index.php/home/login/check' => fn () => [200, [], 'ok'],
            'GET /index.php/home/index/ClosedOrderList' => fn () => [200, [], '<p>denied</p>'],
        ]);
        try {
            (new Client($this->automatic(), null, false))->login();
            $this->fail('login accepted');
        } catch (\App\Btgt\ParseError $e) {
            $this->assertStringContainsString('closeList', $e->getMessage());
        }
        foreach (['action="https://other.example/login"', 'method="get"', 'id="mfa"'] as $attr) {
            $calls = $this->fake(['GET /' => fn () => [200, [], "<form $attr><input name=\"u\"><input type=\"password\" name=\"p\"></form>"]]);
            $env = $this->automatic();
            $env['allowedHosts'][] = 'other.example';
            try {
                (new Client($env, null, false))->login();
                $this->fail("credentials sent for $attr");
            } catch (\Throwable) {
            }
            $this->assertCount(1, $calls, $attr);
        }
    }

    public function testCookiesRedirectsAndSearchBody(): void
    {
        $calls = $this->fake([
            'GET /index.php/home/login' => fn () => [200, ['Set-Cookie' => 'PHPSESSID=abc123; Path=/; Secure; HttpOnly'], self::fx('login.html')],
            'POST /index.php/home/login/check' => fn () => [302, ['Location' => '/index.php/home/index/ClosedOrderList', 'Set-Cookie' => 'auth=ok; Path=/index.php; Secure'], ''],
            'GET /index.php/home/index/ClosedOrderList' => fn () => [200, [], self::fx('closed-order-list.html')],
            'POST /index.php/home/index/ClosedOrderList' => fn () => [200, [], self::fx('closed-order-list.html')],
        ]);
        $c = new Client(Config::env(), null, false);
        $c->login();
        $post = array_values(array_filter((array) $calls, fn ($x) => $x['method'] === 'POST'))[0];
        $this->assertSame('PHPSESSID=abc123', $post['cookie']);
        $this->assertStringContainsString('csrf_token=tok-123', $post['body']);
        $this->assertStringContainsString('user_name=test-user', $post['body']);
        $this->assertSame(['GET', '/index.php/home/index/ClosedOrderList'], [$calls[2]['method'], $calls[2]['url']]);
        $this->assertStringContainsString('auth=ok', $calls[2]['cookie']);
        $this->assertCount(2, Parse::shipmentList($c->shipmentList('2026-12-01', '2026-12-23')));
        $this->assertSame('searchdate=2026-12-01&searchdate2=2026-12-23&closeId=0&search=%D0%A5%D0%B0%D0%B9%D1%85', $calls[count($calls) - 1]['body']);
    }

    public function testForeignRedirectAndCookieRejected(): void
    {
        $p = '/index.php/shop/index/ViewOrder/1/2026-12-20';
        $calls = $this->fake(["GET $p" => fn () => [302, ['Location' => 'https://evil.example.com/steal'], '']]);
        try {
            (new Http(Config::env(), new CookieJar()))->request($p);
            $this->fail('followed');
        } catch (UrlError $e) {
            $this->assertMatchesRegularExpression('/Чиглүүлэлтийг дагасангүй/u', $e->getMessage());
        }
        $this->assertCount(1, $calls);
        $this->fake(["GET $p" => fn () => [200, ['Set-Cookie' => 'x=1; Domain=evil.example.com; Path=/'], '<div>ok</div>']]);
        $http = new Http(Config::env(), new CookieJar());
        $http->request($p);
        $this->assertSame('', $http->jar->header('https://app.gps.mn/'));
    }

    public function testSessionExpiryReloginOnceAndLoginFailures(): void
    {
        $logins = 0;
        $served = 0;
        $p = '/index.php/shop/index/ViewOrder/1/2026-12-20';
        $this->fake([
            'GET /index.php/home/index/ClosedOrderList' => fn () => [200, [], self::fx('closed-order-list.html')],
            'GET /index.php/home/login' => fn () => [200, [], self::fx('login.html')],
            'POST /index.php/home/login/check' => function () use (&$logins) {
                $logins++;
                return [200, ['Set-Cookie' => "PHPSESSID=s$logins; Path=/; Secure"], '<html>Тавтай морил</html>'];
            },
            "GET $p" => function () use (&$served) {
                return $served++ === 0 ? [302, ['Location' => '/index.php/home/login'], ''] : [200, [], self::fx('invoice.html')];
            },
        ]);
        $c = new Client(Config::env(), new CookieJar(), false);
        $page = $c->page($p);
        $this->assertSame(1, $logins);
        $this->assertCount(6, Parse::invoice($page)['lines']);

        $this->fake(['GET /index.php/home/login' => fn () => [200, [], self::fx('login.html')], 'POST /index.php/home/login/check' => fn () => [200, [], self::fx('login.html')]]);
        try {
            (new Client(Config::env(), null, false))->login();
            $this->fail('bad password accepted');
        } catch (LoginError $e) {
            $this->assertStringNotContainsString('test-pass-secret', $e->getMessage());
        }
        $this->fake(['GET /index.php/home/login' => fn () => [200, [], str_replace('</form>', '<div class="g-recaptcha"></div></form>', self::fx('login.html'))]]);
        try {
            (new Client(Config::env(), null, false))->login();
            $this->fail('captcha bypassed');
        } catch (LoginError $e) {
            $this->assertStringContainsString('CAPTCHA', $e->getMessage());
        }
        Env::set('BTGT_USERNAME_FIELD', 'username');
        $calls = $this->fake(['GET /index.php/home/login' => fn () => [200, [], self::fx('login.html')]]);
        try {
            (new Client(Config::env(), null, false))->login();
            $this->fail('wrong field accepted');
        } catch (LoginError $e) {
            $this->assertMatchesRegularExpression('/талбарын нэр/u', $e->getMessage());
            $this->assertContains('user_name (text)', $e->detectedFields);
        }
        $this->assertCount(0, array_filter((array) $calls, fn ($x) => $x['method'] === 'POST'));
    }

    public function testRateLimitAndUnauthorized(): void
    {
        $this->fake([
            'GET /index.php/shop/index/ViewOrder/1/2026-12-20' => fn () => [429, ['Retry-After' => '120'], 'slow down'],
            'GET /index.php/shop/index/ViewOrder/2/2026-12-20' => fn () => [401, [], 'no'],
        ]);
        $http = new Http(Config::env(), new CookieJar());
        try {
            $http->request('/index.php/shop/index/ViewOrder/1/2026-12-20');
            $this->fail('no rate limit');
        } catch (RateLimitError $e) {
            $this->assertSame(120_000, $e->retryAfterMs);
        }
        $this->expectException(SessionExpiredError::class);
        $http->request('/index.php/shop/index/ViewOrder/2/2026-12-20');
    }

    public function testRetryAfterBoundsCryptoAndCookieJar(): void
    {
        $this->assertSame(5_000, Http::retryAfterMs('1'));
        $this->assertSame(1_800_000, Http::retryAfterMs('99999'));
        $this->assertSame(60_000, Http::retryAfterMs(null));
        $enc = Crypto::encrypt('{"cookies":[]}', 'test-only-session-key');
        $this->assertStringStartsWith('v2.', $enc);
        $this->assertSame('{"cookies":[]}', Crypto::decrypt($enc, 'test-only-session-key'));
        $this->assertNull(Crypto::decrypt($enc, 'another-session-key-123'));
        $this->assertNull(Crypto::decrypt('v1.aaa.bbb.ccc', 'test-only-session-key')); // old Node format -> re-login
        $jar = new CookieJar();
        $jar->setCookie('a=1; Path=/', 'https://app.gps.mn/index.php/x');
        $jar->setCookie('b=2; Path=/index.php; Secure', 'https://app.gps.mn/index.php/x');
        $jar->setCookie('c=3; Max-Age=0', 'https://app.gps.mn/');
        $this->assertSame('b=2; a=1', $jar->header('https://app.gps.mn/index.php/y'));
        $this->assertSame('a=1', $jar->header('https://app.gps.mn/other'));
        $this->assertSame('b=2; a=1', CookieJar::fromArray($jar->toArray())->header('https://app.gps.mn/index.php/y'));
    }

    public function testClassificationRangesAndExportSafety(): void
    {
        $this->assertSame(['channelId' => 'C', 'source' => 'CUSTOMER'], Classify::resolve('AUTO', 'C', 'R'));
        $this->assertSame(['channelId' => 'R', 'source' => 'REPRESENTATIVE'], Classify::resolve('AUTO', null, 'R'));
        $this->assertSame(['channelId' => null, 'source' => 'NONE'], Classify::resolve('CUSTOMER', null, 'R'));
        $this->assertSame(['channelId' => 'R', 'source' => 'REPRESENTATIVE'], Classify::resolve('REPRESENTATIVE', 'C', 'R'));
        $rows = [
            ['channelId' => 'A', 'startDate' => '2026-01-01', 'endDate' => '2026-06-30', 'createdAt' => '2026-01-01 00:00:00.000'],
            ['channelId' => 'B', 'startDate' => '2026-07-01', 'endDate' => null, 'createdAt' => '2026-07-01 00:00:00.000'],
            ['channelId' => 'C', 'startDate' => '2026-07-01', 'endDate' => null, 'createdAt' => '2026-07-02 00:00:00.000'],
        ];
        $this->assertSame('A', Classify::effective($rows, '2026-03-01')['channelId']);
        $this->assertSame('C', Classify::effective($rows, '2026-08-01')['channelId']);
        $this->assertNull(Classify::effective($rows, '2025-12-31'));
        $this->assertSame([['2026-12-01', '2026-12-07'], ['2026-12-08', '2026-12-14'], ['2026-12-15', '2026-12-16']], Sync::dateWindows('2026-12-01', '2026-12-16'));
        $this->assertNull(Sync::validateRange('2026-12-01', '2026-12-02', '2026-12-23'));
        $this->assertNotNull(Sync::validateRange('2026-12-05', '2026-12-02', '2026-12-23'));
        $this->assertNotNull(Sync::validateRange('2026-12-01', '2026-12-24', '2026-12-23'));
        $this->assertNotNull(Sync::validateRange('2026-02-30', '2026-03-01', '2026-12-23'));
        $this->assertSame("'=SUM(A1)", Export::safeText('=SUM(A1)'));
        $this->assertSame("'-5", Export::safeText('-5'));
        $this->assertSame('Тест', Export::safeText('Тест'));
    }

    public function testExplorerIsPassive(): void
    {
        $env = Config::env();
        $this->assertSame('/index.php/shop/index/ViewOrder/{id}/{date}?a={v}', Explorer::pathTemplate('https://app.gps.mn/index.php/shop/index/ViewOrder/5/2026-12-20?a=1&a=2'));
        $this->assertSame('approved-read', Explorer::classifyHref('/index.php/shop/index/ViewOrder/1/2026-12-20', 'https://app.gps.mn/', $env)['kind']);
        $this->assertSame('potential-write', Explorer::classifyHref('/index.php/home/index/deleteOrder/1', 'https://app.gps.mn/', $env)['kind']);
        $this->assertSame('external', Explorer::classifyHref('https://evil.example.com/x', 'https://app.gps.mn/', $env)['kind']);
        $this->assertSame('javascript', Explorer::classifyHref('javascript:void(0)', 'https://app.gps.mn/', $env)['kind']);
        $page = Explorer::analyzePage(self::fx('closed-order-list.html'), 'https://app.gps.mn/index.php/home/index/ClosedOrderList', 'Жагсаалт', $env);
        $this->assertSame('/index.php/home/index/ClosedOrderList', $page['path']);
        $this->assertNotEmpty($page['tables']);
        $this->assertSame('table#closeList', $page['tables'][0]['selector']);
        // hidden field VALUES never leave the explorer
        $login = Explorer::analyzePage(self::fx('login.html'), 'https://app.gps.mn/index.php/home/login', 'Нэвтрэх', $env);
        $this->assertStringNotContainsString('tok-123', json_encode($login, JSON_UNESCAPED_UNICODE));
        $this->assertSame('login', $login['forms'][0]['purpose']);
        $d = Explorer::aggregate([$page + ['key' => 'k', 'status' => 'ok', 'httpStatus' => 200, 'durationMs' => 1, 'error' => null, 'parsed' => ['parser' => 'parseShipmentList', 'records' => 2, 'ok' => true, 'message' => null]]], $env, '2026-12-23T00:00:00.000Z', 1);
        $report = Explorer::buildReport($d);
        $this->assertCount(10, $report['questions']);
        $this->assertSame('unknown', $report['questions'][4]['answer']); // writes are never reported as working
        $this->assertFalse($d['writeEnabled']);
    }
}
