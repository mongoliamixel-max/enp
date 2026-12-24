<?php

declare(strict_types=1);

namespace Tests\Integration;

use App\Btgt\Analytics;
use App\Btgt\Client;
use App\Btgt\Config;
use App\Btgt\CookieJar;
use App\Btgt\Export;
use App\Btgt\Http;
use App\Btgt\HttpError as BtgtHttpError;
use App\Btgt\RateLimitError;
use App\Btgt\Source;
use App\Btgt\Sync;
use App\Btgt\SyncError;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;
use App\Support\Settings;
use Tests\DbTestCase;

/** Fake BTGT: every shipment has the same two orders; every invoice is the 6-line fixture. */
final class FakeBtgtSource implements Source
{
    public int $count = 0;
    /** @var array<string,\Throwable> */
    public array $fail = [];
    /** @var null|callable(string,string):string */
    public $transform = null;

    private static function fx(string $n): string
    {
        return (string) file_get_contents(__DIR__ . '/../fixtures/btgt/' . $n);
    }

    public function shipmentList(string $from, string $to): string
    {
        $this->count++;
        return self::fx('closed-order-list.html');
    }

    public function page(string $path): string
    {
        $this->count++;
        if (isset($this->fail[$path])) {
            throw $this->fail[$path];
        }
        if (preg_match('#ShopClosedOrderList/5001#', $path)) {
            $html = self::fx('shop-closed-order-list.html');
        } elseif (preg_match('#ShopClosedOrderList#', $path)) {
            $html = '<html><body><table><tr><th>Падаан</th></tr></table></body></html>';
        } else {
            $html = self::fx('invoice.html');
        }
        return $this->transform ? ($this->transform)($path, $html) : $html;
    }

    public function requests(): int
    {
        return $this->count;
    }
}

/** Ports of tests/btgt-sync.test.ts, btgt-analytics.test.ts and btgt-live-orders.test.ts against the TEST database. */
final class BtgtTest extends DbTestCase
{
    private string $admin;
    private \DateTimeImmutable $now;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = $this->mkEmp('Админ', ['SYSTEM_ADMIN']);
        $this->now = new \DateTimeImmutable('2026-12-23T04:00:00Z');
        Env::set('BTGT_REQUEST_DELAY_MS', '0');
        Env::set('BTGT_SESSION_ENCRYPTION_KEY', 'fixture-session-key');
        Env::set('BTGT_USERNAME', 'fixture');
        Env::set('BTGT_PASSWORD', 'fixture-password');
        foreach (['BTGT_LOGIN_URL', 'BTGT_USERNAME_FIELD', 'BTGT_PASSWORD_FIELD', 'BTGT_LOGIN_MODE'] as $k) {
            Env::set($k, null);
        }
        Http::$transport = null;
    }

    protected function tearDown(): void
    {
        Http::$transport = null;
        parent::tearDown();
    }

    private static function fx(string $n): string
    {
        return (string) file_get_contents(__DIR__ . '/../fixtures/btgt/' . $n);
    }

    private function drain(Source $src, int $max = 20): array
    {
        $last = [];
        for ($i = 0; $i < $max; $i++) {
            $last = Sync::runBatch($src, 50, $this->now);
            if (($last['jobStatus'] ?? null) !== 'RUNNING' || $last['status'] === 'DEFERRED') {
                break;
            }
        }
        return $last;
    }

    public function testEncryptedSessionPersistedAndReused(): void
    {
        Http::$transport = function (string $method, string $url) {
            if ($method === 'POST') {
                return ['status' => 200, 'headers' => ['set-cookie' => ['sid=fixture-token; Secure; Path=/']], 'body' => 'ok'];
            }
            return ['status' => 200, 'headers' => [], 'body' => str_ends_with($url, 'ClosedOrderList') ? self::fx('closed-order-list.html') : self::fx('login.html')];
        };
        (new Client())->login();
        $row = Db::one("SELECT status, sessionData FROM btgt_connection WHERE id = 'default'");
        $this->assertSame('CONNECTED', $row['status']);
        $this->assertNotEmpty($row['sessionData']);
        $this->assertStringNotContainsString('fixture-token', $row['sessionData']);
        $seen = [];
        Http::$transport = function (string $method, string $url, array $headers) use (&$seen) {
            $seen[] = $headers['Cookie'] ?? '';
            return ['status' => 200, 'headers' => [], 'body' => self::fx('closed-order-list.html')];
        };
        $restored = new Client();
        $restored->shipmentList('2026-12-22', '2026-12-22');
        $this->assertSame(1, $restored->requests());
        $this->assertSame(['sid=fixture-token'], $seen);
    }

    public function testFullSyncIdempotentWithSeparateAmounts(): void
    {
        $job = Sync::create('2026-12-20', '2026-12-21', 'MANUAL', null, $this->now);
        $r = $this->drain(new FakeBtgtSource());
        $this->assertSame('COMPLETED', $r['jobStatus']);
        $this->assertSame(2, (int) Db::value('SELECT COUNT(*) FROM btgt_shipments'));
        $this->assertSame(2, (int) Db::value('SELECT COUNT(*) FROM btgt_orders'));
        $this->assertSame(6, (int) Db::value('SELECT COUNT(*) FROM btgt_products'));
        $this->assertSame(12, (int) Db::value('SELECT COUNT(*) FROM btgt_order_items'));
        $agg = Db::one("SELECT SUM(i.totalQty) AS q, SUM(i.lineTotal) AS t FROM btgt_order_items i JOIN btgt_orders o ON o.id = i.orderId WHERE o.externalId = '900001'");
        $this->assertEquals(14, (float) $agg['q']);
        $this->assertEquals(102400, (float) $agg['t']);
        $o = Db::one("SELECT o.*, t.name AS taker, d.name AS delivery FROM btgt_orders o LEFT JOIN btgt_employees t ON t.id = o.orderTakerId LEFT JOIN btgt_employees d ON d.id = o.deliveryPersonId WHERE o.externalId = '900002'");
        $this->assertEquals(50000, (float) $o['orderAmount']);
        $this->assertEquals(45000, (float) $o['deliveredAmount']);
        $this->assertEquals(5000, (float) $o['returnAmount']);
        $this->assertEquals(102400, (float) $o['invoiceAmount']);
        $this->assertSame('Тест ХТ', $o['taker']);
        $this->assertSame('Тест Борлуулагч', $o['delivery']);
        $p = Sync::progress($job['id']);
        foreach (['status' => 'COMPLETED', 'shipmentsTotal' => 2, 'shipmentsDone' => 2, 'ordersFound' => 2, 'ordersDone' => 2, 'ordersFailed' => 0, 'remaining' => 0, 'percent' => 100] as $k => $v) {
            $this->assertSame($v, $p[$k], $k);
        }
        $this->assertSame('2026-12-21', Db::value("SELECT syncedThrough FROM btgt_connection WHERE id = 'default'"));
        Sync::create('2026-12-20', '2026-12-21', 'MANUAL', null, $this->now);
        $this->assertSame('COMPLETED', $this->drain(new FakeBtgtSource())['jobStatus']);
        $this->assertSame(2, (int) Db::value('SELECT COUNT(*) FROM btgt_orders'));
        $this->assertSame(12, (int) Db::value('SELECT COUNT(*) FROM btgt_order_items'));
    }

    public function testChangedInvoiceLinesReplacedAndDuplicateJobRefused(): void
    {
        Sync::create('2026-12-20', '2026-12-20', 'MANUAL', null, $this->now);
        $this->drain(new FakeBtgtSource());
        $changed = new FakeBtgtSource();
        $changed->transform = fn ($p, $h) => preg_match('#ViewOrder/900001#', $p) ? (string) preg_replace('#<tr><td>6</td>[\s\S]*?</tr>#u', '', $h, 1) : $h;
        Sync::create('2026-12-20', '2026-12-20', 'MANUAL', null, $this->now);
        $this->drain($changed);
        $this->assertSame(5, (int) Db::value("SELECT COUNT(*) FROM btgt_order_items i JOIN btgt_orders o ON o.id = i.orderId WHERE o.externalId = '900001'"));
        Sync::create('2026-12-20', '2026-12-21', 'MANUAL', null, $this->now);
        $this->expectException(SyncError::class);
        Sync::create('2026-12-20', '2026-12-21', 'MANUAL', null, $this->now);
    }

    public function testFailedInvoicePartialThenRetry(): void
    {
        $src = new FakeBtgtSource();
        $src->fail['/index.php/shop/index/ViewOrder/900002/2026-12-20'] = new BtgtHttpError('BTGT серверийн алдаа (500)', 500, true);
        $job = Sync::create('2026-12-20', '2026-12-21', 'MANUAL', null, $this->now);
        $this->drain($src);
        for ($i = 0; $i < 3; $i++) {
            Db::run("UPDATE btgt_sync_tasks SET nextAttemptAt = '1970-01-01 00:00:00.000' WHERE jobId = ? AND status = 'PENDING'", [$job['id']]);
            $this->drain($src);
        }
        $p = Sync::progress($job['id']);
        $this->assertSame('PARTIAL', $p['status']);
        $this->assertSame(1, $p['ordersFailed']);
        $this->assertSame(1, $p['failedTasks']);
        $this->assertSame('FAILED', Db::value("SELECT detailStatus FROM btgt_orders WHERE externalId = '900002'"));
        $src->fail = [];
        $this->assertSame(1, Sync::retryFailed($job['id']));
        $this->assertSame('COMPLETED', $this->drain($src)['jobStatus']);
    }

    public function testLeaseResumeRateLimitCancelAndLock(): void
    {
        $job = Sync::create('2026-12-20', '2026-12-20', 'MANUAL', null, $this->now);
        Db::run("UPDATE btgt_sync_jobs SET status = 'RUNNING' WHERE id = ?", [$job['id']]);
        Db::run("UPDATE btgt_sync_tasks SET status = 'RUNNING', startedAt = ? WHERE jobId = ?", [Clock::db(Clock::now()->modify('-1 hour')), $job['id']]);
        $this->assertSame('COMPLETED', $this->drain(new FakeBtgtSource())['jobStatus']);

        $job = Sync::create('2026-12-21', '2026-12-21', 'MANUAL', null, $this->now);
        $limited = new FakeBtgtSource();
        $limited->fail['/index.php/home/index/ShopClosedOrderList/5001/77'] = new RateLimitError(120_000, 429);
        $r = Sync::runBatch($limited, 50, $this->now);
        $this->assertSame('DEFERRED', $r['status']);
        $this->assertSame(0, (int) Db::value("SELECT COUNT(*) FROM btgt_sync_tasks WHERE jobId = ? AND status = 'PENDING' AND nextAttemptAt < ?", [$job['id'], Clock::db(Clock::now()->modify('+100 seconds'))]));

        // another runner holds the lock -> nothing happens
        $lock = \App\Support\Locks::acquire(Sync::LOCK, 60_000);
        $this->assertSame('LOCKED', Sync::runBatch(new FakeBtgtSource(), 50, $this->now)['status']);
        \App\Support\Locks::release($lock);

        Sync::cancel($job['id']);
        $this->assertSame('CANCELLED', Db::value('SELECT status FROM btgt_sync_jobs WHERE id = ?', [$job['id']]));
        $this->assertSame(0, (int) Db::value("SELECT COUNT(*) FROM btgt_sync_tasks WHERE jobId = ? AND status IN ('PENDING','RUNNING')", [$job['id']]));
    }

    public function testScheduledNeedsConnectionAndNeverBackfills(): void
    {
        Settings::set('btgt.autoEnabled', 'true');
        $this->assertSame(['skipped' => 'Хүлээгдэж буй таталт алга'], Sync::scheduled($this->now));
        Db::insert('btgt_connection', ['id' => 'default', 'status' => 'CONNECTED', 'syncedThrough' => '2026-11-01', 'updatedAt' => Clock::db()]);
        $dry = Sync::scheduled($this->now, true);
        $this->assertSame(['wouldCreate' => ['from' => '2026-12-17', 'to' => '2026-12-23']], $dry); // floor = today - 6
        $this->assertSame(0, (int) Db::value('SELECT COUNT(*) FROM btgt_sync_jobs'));
    }

    public function testAnalyticsClassificationAndExport(): void
    {
        Sync::create('2026-12-20', '2026-12-21', 'MANUAL', null, $this->now);
        $this->drain(new FakeBtgtSource());
        $f = Analytics::parseFilters([], 'AUTO');
        $s = Analytics::summary($f);
        $this->assertSame(2, $s['invoices']);
        $this->assertEquals(152400, $s['orderAmount']);
        $this->assertEquals(147400, $s['deliveredAmount']);
        $this->assertEquals(5000, $s['returnAmount']);
        $this->assertEquals(142400, $s['netSales']);
        $this->assertEquals(28, $s['qty']);
        $this->assertSame(100, $s['completeness']);
        // nothing classified yet: everything is "Ангилаагүй"
        $byCh = Analytics::byChannel($f);
        $un = array_values(array_filter($byCh, fn ($c) => $c['code'] === 'UNCLASSIFIED'))[0];
        $this->assertSame(2, $un['invoices']);
        // assign the customer of 900001 to a channel through the API (reclassifies)
        $this->actAs($this->admin);
        $this->assertSame(200, $this->api('POST', '/api/management/btgt/channels/create', ['name' => 'Зах'])->status);
        $ch = Db::value("SELECT id FROM btgt_sales_channels WHERE name = 'Зах'");
        $cust = Db::value("SELECT customerId FROM btgt_orders WHERE externalId = '900001'");
        $r = $this->api('POST', '/api/management/btgt/customers/assign', ['customerId' => [$cust], 'channelId' => $ch, 'startDate' => '2026-12-01']);
        $this->assertSame(200, $r->status, $r->body);
        $this->assertSame($ch, Db::value("SELECT customerChannelId FROM btgt_orders WHERE externalId = '900001'"));
        $byCh = array_column(Analytics::byChannel($f), null, 'name');
        $this->assertSame(1, $byCh['Зах']['invoices']);
        $this->assertSame(0, Analytics::byChannel(['mode' => 'REPRESENTATIVE'] + $f)[0]['invoices'] ?? 0);
        // a channel with assignments cannot be deleted
        $this->assertSame(400, $this->api('POST', '/api/management/btgt/channels/delete', ['id' => $ch])->status);

        $page = $this->body($this->api('GET', '/api/management/sales-analytics?tab=overview'));
        $this->assertTrue($page['ok']);
        $this->assertSame(2, $page['data']['data']['summary']['invoices']);
        foreach (['products', 'channels', 'reps', 'customers', 'invoices', 'sync', 'settings', 'live'] as $tab) {
            $res = $this->api('GET', "/api/management/sales-analytics?tab=$tab");
            $this->assertSame(200, $res->status, "$tab: " . $res->body);
            $this->assertStringNotContainsString('fixture-password', $res->body);
            $this->assertStringNotContainsString('sessionData', $res->body);
        }
        $inv = Db::value("SELECT id FROM btgt_orders WHERE externalId = '900001'");
        $d = $this->body($this->api('GET', "/api/management/sales-analytics/invoices/$inv"));
        $this->assertCount(6, $d['data']['order']['items']);
        $this->assertSame('Зах', $d['data']['channel']);
        $this->assertSame('CUSTOMER', $d['data']['source']);

        foreach (array_keys(Export::TYPES) as $type) {
            $file = Export::toFile($type, $f);
            $this->assertGreaterThan(1000, filesize($file), $type);
            $this->assertSame("PK", substr((string) file_get_contents($file, false, null, 0, 2), 0, 2));
            @unlink($file);
        }
        $res = $this->api('GET', '/api/management/sales-analytics/export?type=matrix&measure=amount');
        $this->assertSame(200, $res->status);
        $this->assertStringContainsString('spreadsheetml', $res->headers['Content-Type']);
        $this->assertSame(1, (int) Db::value("SELECT COUNT(*) FROM audit_logs WHERE action = 'BTGT_EXPORT'"));
        $this->assertSame(400, $this->api('GET', '/api/management/sales-analytics/export?type=bad')->status);
    }

    public function testAccessIsAdminOnlyAndLiveOrdersNeedConnection(): void
    {
        $emp = $this->mkEmp('Ажилтан');
        $this->actAs($emp);
        foreach (['/api/management/sales-analytics', '/api/management/sales-analytics/live-orders?from=2026-12-20&to=2026-12-20'] as $p) {
            $this->assertSame(403, $this->api('GET', $p)->status, $p);
        }
        $this->assertSame(403, $this->api('POST', '/api/management/btgt/sync/start', ['from' => '2026-12-20', 'to' => '2026-12-20'])->status);
        $this->actAs($this->admin);
        $r = $this->api('GET', '/api/management/sales-analytics/live-orders?from=2026-12-20&to=2026-12-20');
        $this->assertSame(409, $r->status);
        $this->assertSame(400, $this->api('GET', '/api/management/sales-analytics/live-orders?from=2026-12-21&to=2026-12-20')->status);
        // a sync job is only queued (no upstream request from the web request)
        Http::$transport = fn () => throw new \LogicException('no upstream request expected');
        $r = $this->api('POST', '/api/management/btgt/sync/start', ['from' => '2026-12-20', 'to' => '2026-12-20']);
        $this->assertSame(200, $r->status, $r->body);
        $job = Db::value('SELECT id FROM btgt_sync_jobs');
        $p = $this->body($this->api('GET', "/api/management/btgt/sync/jobs/$job"));
        $this->assertSame('PENDING', $p['data']['status']);
        // without a CONNECTED connection the batch stops instead of logging in
        $this->assertSame('STOPPED', Sync::runBatch(null, null, $this->now)['status']);
    }
}
