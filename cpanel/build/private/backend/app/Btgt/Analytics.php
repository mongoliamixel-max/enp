<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Clock;
use App\Support\Db;

/**
 * Sales analytics over the synchronised BTGT data (src/server/btgt/analytics.ts).
 * Filtered, aggregated, sorted and paginated in SQL (parameterised, plain
 * MySQL/MariaDB). Amount semantics are kept apart: orderAmount, deliveredAmount,
 * returnAmount, lineTotal. Net sales only when every order has both values.
 */
final class Analytics
{
    public const FILTER_KEYS = ['from', 'to', 'mode', 'departmentId', 'channelId', 'repId', 'deliveryId', 'customer', 'customerId', 'product', 'productCode', 'productId', 'brand', 'branch', 'payment', 'shipment', 'invoice', 'status'];
    public const PAGE_SIZE = 50;
    public const FROM_ORDERS = 'FROM btgt_orders o LEFT JOIN btgt_shipments s ON s.id = o.shipmentId LEFT JOIN btgt_customers c ON c.id = o.customerId';
    public const FROM_ITEMS = 'FROM btgt_orders o LEFT JOIN btgt_shipments s ON s.id = o.shipmentId LEFT JOIN btgt_customers c ON c.id = o.customerId JOIN btgt_order_items i ON i.orderId = o.id JOIN btgt_products p ON p.id = i.productId';

    private static function one(mixed $v): string
    {
        return is_array($v) ? (string) ($v[0] ?? '') : (string) ($v ?? '');
    }

    private static function text(mixed $v, int $max = 120): string
    {
        return mb_substr(trim(self::one($v)), 0, $max);
    }

    /** Query params -> validated filters (defaults: all imported dates, the configured mode). */
    public static function parseFilters(array $sp, string $defaultMode = 'AUTO'): array
    {
        $re = '/^\d{4}-\d{2}-\d{2}$/';
        $from = self::one($sp['from'] ?? null);
        $to = self::one($sp['to'] ?? null);
        if (!preg_match($re, $from)) {
            $from = '';
        }
        if (!preg_match($re, $to)) {
            $to = '';
        }
        if ($from && $to && $from > $to) {
            [$from, $to] = [$to, $from];
        }
        $mode = self::one($sp['mode'] ?? null);
        $f = ['from' => $from, 'to' => $to, 'mode' => Classify::isMode($mode) ? $mode : (Classify::isMode($defaultMode) ? $defaultMode : 'AUTO')];
        foreach (['departmentId', 'channelId', 'repId', 'deliveryId', 'customerId', 'productCode', 'productId', 'payment', 'shipment', 'invoice', 'status'] as $k) {
            $f[$k] = self::text($sp[$k] ?? null, 64);
        }
        foreach (['customer', 'product', 'brand', 'branch'] as $k) {
            $f[$k] = self::text($sp[$k] ?? null);
        }
        $out = [];
        foreach (self::FILTER_KEYS as $k) {
            $out[$k] = $f[$k];
        }
        return $out;
    }

    private static function like(string $s): string
    {
        return '%' . preg_replace('/[\\\\%_]/', '\\\\$0', $s) . '%';
    }

    /** @return array{f:array,ch:string,src:string,unclassified:string} */
    public static function ctx(array $f): array
    {
        $u = Classify::unclassifiedChannelId();
        return ['f' => $f, 'ch' => Classify::channelExpr($f['mode'], $u), 'src' => Classify::sourceExpr($f['mode']), 'unclassified' => $u];
    }

    private static function productConds(array $f, string $a): array
    {
        $out = [];
        if ($f['productId']) {
            $out[] = ["$a.id = ?", $f['productId']];
        }
        if ($f['productCode']) {
            $out[] = ["$a.code LIKE ?", self::like($f['productCode'])];
        }
        if ($f['product']) {
            $out[] = ["$a.name LIKE ?", self::like($f['product'])];
        }
        if ($f['brand']) {
            $out[] = ["$a.brand = ?", $f['brand']];
        }
        return $out;
    }

    /**
     * WHERE for order-level queries; product filters become EXISTS on the lines.
     * @return array{0:string,1:list<mixed>}
     */
    public static function orderWhere(array $c, bool $items = false): array
    {
        $f = $c['f'];
        $conds = [];
        $params = [];
        $add = function (string $sql, mixed ...$p) use (&$conds, &$params) {
            $conds[] = $sql;
            array_push($params, ...$p);
        };
        if ($f['from']) {
            $add('o.orderDate >= ?', $f['from']);
        }
        if ($f['to']) {
            $add('o.orderDate <= ?', $f['to']);
        }
        if ($f['channelId']) {
            $add($c['ch'] . ' = ?', $f['channelId']);
        }
        if ($f['departmentId']) {
            $add('o.repDepartmentId = ?', $f['departmentId']);
        }
        if ($f['repId']) {
            $add('o.orderTakerId = ?', $f['repId']);
        }
        if ($f['deliveryId']) {
            $add('o.deliveryPersonId = ?', $f['deliveryId']);
        }
        if ($f['customerId']) {
            $add('o.customerId = ?', $f['customerId']);
        }
        if ($f['customer']) {
            $add('(c.name LIKE ? OR c.code LIKE ?)', self::like($f['customer']), self::like($f['customer']));
        }
        if ($f['branch']) {
            $add('s.branch = ?', $f['branch']);
        }
        if ($f['payment']) {
            $add('o.paymentMethod = ?', $f['payment']);
        }
        if ($f['shipment']) {
            $add('s.externalId = ?', $f['shipment']);
        }
        if ($f['invoice']) {
            $add('o.invoiceNumber LIKE ?', self::like($f['invoice']));
        }
        if ($f['status']) {
            $add('o.status = ?', $f['status']);
        }
        $pc = self::productConds($f, $items ? 'p' : 'pp');
        if ($pc) {
            if ($items) {
                foreach ($pc as [$sql, $v]) {
                    $add($sql, $v);
                }
            } else {
                $add('EXISTS (SELECT 1 FROM btgt_order_items ii JOIN btgt_products pp ON pp.id = ii.productId WHERE ii.orderId = o.id AND ' . implode(' AND ', array_column($pc, 0)) . ')', ...array_column($pc, 1));
            }
        }
        return [$conds ? 'WHERE ' . implode(' AND ', $conds) : 'WHERE 1=1', $params];
    }

    private static function n(mixed $v): float|int
    {
        return Numbers::num($v);
    }

    private static function sn(mixed $v): ?string
    {
        return $v === null || $v === '' ? null : (string) $v;
    }

    // ------------------------------------------------------------ overview

    public static function summary(array $f): array
    {
        $c = self::ctx($f);
        [$w, $p] = self::orderWhere($c);
        $o = Db::one("SELECT COUNT(*) AS invoices, COUNT(DISTINCT o.customerId) AS customers,
              SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount, SUM(o.returnAmount) AS returnAmount,
              SUM(CASE WHEN o.deliveredAmount IS NULL OR o.returnAmount IS NULL THEN 1 ELSE 0 END) AS netUnknown,
              SUM(CASE WHEN o.detailStatus = 'DONE' THEN 1 ELSE 0 END) AS detailed,
              SUM(CASE WHEN o.detailStatus = 'FAILED' THEN 1 ELSE 0 END) AS failed
            " . self::FROM_ORDERS . " $w", $p);
        [$wi, $pi] = self::orderWhere($c, true);
        $i = Db::one('SELECT COUNT(DISTINCT i.productId) AS products, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount ' . self::FROM_ITEMS . " $wi", $pi);
        $invoices = self::n($o['invoices']);
        $netKnown = $invoices > 0 && self::n($o['netUnknown']) == 0;
        return [
            'invoices' => $invoices,
            'customers' => self::n($o['customers']),
            'orderAmount' => self::n($o['orderAmount']),
            'deliveredAmount' => self::n($o['deliveredAmount']),
            'returnAmount' => self::n($o['returnAmount']),
            'netSales' => $netKnown ? self::n($o['deliveredAmount']) - self::n($o['returnAmount']) : null,
            'products' => self::n($i['products']),
            'qty' => self::n($i['qty']),
            'lineAmount' => self::n($i['amount']),
            'detailed' => self::n($o['detailed']),
            'failed' => self::n($o['failed']),
            'completeness' => $invoices ? (int) floor(self::n($o['detailed']) / $invoices * 100) : 100,
        ];
    }

    public static function trend(array $f, string $unit): array
    {
        $c = self::ctx($f);
        [$w, $p] = self::orderWhere($c);
        $key = $unit === 'day' ? 'o.orderDate' : 'LEFT(o.orderDate, 7)';
        $rows = Db::all("SELECT $key AS k, COUNT(*) AS invoices, SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount " . self::FROM_ORDERS . " $w GROUP BY k ORDER BY k", $p);
        return array_map(fn ($r) => [
            'key' => str_starts_with((string) $r['k'], '0000-') ? 'Огноогүй' : (string) $r['k'],
            'invoices' => self::n($r['invoices']), 'orderAmount' => self::n($r['orderAmount']), 'deliveredAmount' => self::n($r['deliveredAmount']),
        ], $rows);
    }

    public static function channelList(): array
    {
        return array_map(fn ($r) => ['id' => $r['id'], 'name' => $r['name'], 'code' => $r['code'], 'isSystem' => (bool) $r['isSystem']],
            Db::all('SELECT id, name, code, isSystem FROM btgt_sales_channels ORDER BY sortOrder ASC, name ASC'));
    }

    private static function channelName(array $channels, mixed $id): ?string
    {
        foreach ($channels as $ch) {
            if ($ch['id'] === $id) {
                return $ch['name'];
            }
        }
        return null;
    }

    private static function byKey(array $rows, string $key): array
    {
        $out = [];
        foreach ($rows as $r) {
            $out[(string) $r[$key]] = $r;
        }
        return $out;
    }

    public static function byChannel(array $f): array
    {
        $c = self::ctx($f);
        [$w, $p] = self::orderWhere($c);
        [$wi, $pi] = self::orderWhere($c, true);
        $orders = self::byKey(Db::all("SELECT {$c['ch']} AS ch, COUNT(*) AS invoices, COUNT(DISTINCT o.customerId) AS customers, SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount " . self::FROM_ORDERS . " $w GROUP BY ch", $p), 'ch');
        $items = self::byKey(Db::all("SELECT {$c['ch']} AS ch, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT i.productId) AS products " . self::FROM_ITEMS . " $wi GROUP BY ch", $pi), 'ch');
        return array_map(function ($ch) use ($orders, $items) {
            $o = $orders[$ch['id']] ?? [];
            $i = $items[$ch['id']] ?? [];
            return $ch + [
                'invoices' => self::n($o['invoices'] ?? null), 'customers' => self::n($o['customers'] ?? null),
                'orderAmount' => self::n($o['orderAmount'] ?? null), 'deliveredAmount' => self::n($o['deliveredAmount'] ?? null),
                'qty' => self::n($i['qty'] ?? null), 'amount' => self::n($i['amount'] ?? null), 'products' => self::n($i['products'] ?? null),
            ];
        }, self::channelList());
    }

    // ------------------------------------------------------------ products

    private static function pageArgs(int $page, int $size): string
    {
        return ' LIMIT ' . max(1, $size) . ' OFFSET ' . max(0, ($page - 1) * $size);
    }

    /** Product × channel matrix (one page of products, every channel as columns). */
    public static function productMatrix(array $f, int $page = 1, string $sort = 'amount', int $pageSize = self::PAGE_SIZE): array
    {
        $c = self::ctx($f);
        [$w, $p] = self::orderWhere($c, true);
        $total = self::n(Db::value('SELECT COUNT(DISTINCT i.productId) ' . self::FROM_ITEMS . " $w", $p));
        $channels = self::channelList();
        $order = match ($sort) { 'qty' => 'qty DESC', 'name' => 'p.name ASC', 'customers' => 'customers DESC', default => 'amount DESC' };
        $rows = Db::all('SELECT p.id, p.code, p.name, p.brand, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.customerId) AS customers '
            . self::FROM_ITEMS . " $w GROUP BY p.id, p.code, p.name, p.brand ORDER BY $order, p.code ASC" . self::pageArgs($page, $pageSize), $p);
        $ids = array_column($rows, 'id');
        $cells = [];
        if ($ids) {
            foreach (Db::all("SELECT i.productId AS pid, {$c['ch']} AS ch, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount " . self::FROM_ITEMS . " $w AND i.productId IN (" . Db::in($ids) . ') GROUP BY pid, ch', [...$p, ...$ids]) as $x) {
                $cells[$x['pid'] . '|' . $x['ch']] = $x;
            }
        }
        return [
            'total' => $total,
            'pages' => max(1, (int) ceil($total / $pageSize)),
            'channels' => $channels,
            'rows' => array_map(function ($r) use ($channels, $cells) {
                $by = [];
                foreach ($channels as $ch) {
                    $x = $cells[$r['id'] . '|' . $ch['id']] ?? null;
                    $by[$ch['id']] = ['qty' => self::n($x['qty'] ?? null), 'amount' => self::n($x['amount'] ?? null)];
                }
                return ['id' => (string) $r['id'], 'code' => (string) $r['code'], 'name' => (string) $r['name'], 'brand' => self::sn($r['brand']),
                    'qty' => self::n($r['qty']), 'amount' => self::n($r['amount']), 'customers' => self::n($r['customers']), 'byChannel' => (object) $by];
            }, $rows),
        ];
    }

    public static function productDrill(array $f, string $productId): ?array
    {
        $product = Db::one('SELECT * FROM btgt_products WHERE id = ?', [$productId]);
        if (!$product) {
            return null;
        }
        $pf = ['productId' => $productId] + $f;
        $pf['productId'] = $productId;
        $c = self::ctx($pf);
        [$w, $p] = self::orderWhere($c, true);
        $byRep = Db::all('SELECT e.id, e.name, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.customerId) AS customers '
            . self::FROM_ITEMS . " LEFT JOIN btgt_employees e ON e.id = o.orderTakerId $w GROUP BY e.id, e.name ORDER BY amount DESC LIMIT 50", $p);
        $byCustomer = Db::all('SELECT c.id, c.name, c.code, c.address, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.id) AS invoices, MAX(o.orderDate) AS lastDate '
            . self::FROM_ITEMS . " $w GROUP BY c.id, c.name, c.code, c.address ORDER BY amount DESC LIMIT 100", $p);
        $invoices = Db::all('SELECT o.id, o.invoiceNumber, o.orderDate, c.name AS customer, i.totalQty AS qty, i.unitPrice, i.lineTotal AS amount '
            . self::FROM_ITEMS . " $w ORDER BY o.orderDate DESC, o.invoiceNumber DESC LIMIT 50", $p);
        return [
            'product' => self::productRow($product),
            'byChannel' => self::byChannel($pf),
            'byRep' => array_map(fn ($r) => ['id' => self::sn($r['id']), 'name' => $r['name'] ? (string) $r['name'] : 'Тодорхойгүй', 'qty' => self::n($r['qty']), 'amount' => self::n($r['amount']), 'customers' => self::n($r['customers'])], $byRep),
            'byCustomer' => array_map(fn ($r) => ['id' => self::sn($r['id']), 'name' => $r['name'] ? (string) $r['name'] : 'Тодорхойгүй', 'code' => (string) ($r['code'] ?? ''), 'address' => (string) ($r['address'] ?? ''), 'qty' => self::n($r['qty']), 'amount' => self::n($r['amount']), 'invoices' => self::n($r['invoices']), 'lastDate' => (string) ($r['lastDate'] ?? '')], $byCustomer),
            'invoices' => array_map(fn ($r) => ['id' => (string) $r['id'], 'invoiceNumber' => $r['invoiceNumber'] ? (string) $r['invoiceNumber'] : '—', 'orderDate' => $r['orderDate'] === '0000-00-00' ? 'Огноогүй' : (string) $r['orderDate'], 'customer' => $r['customer'] ? (string) $r['customer'] : '—', 'qty' => self::n($r['qty']), 'unitPrice' => self::n($r['unitPrice']), 'amount' => self::n($r['amount'])], $invoices),
        ];
    }

    /** Prisma-shaped product (decimals as strings, dates as ISO). */
    public static function productRow(array $p): array
    {
        return ['id' => $p['id'], 'code' => $p['code'], 'name' => $p['name'], 'packageSize' => self::sn($p['packageSize']), 'barcode' => $p['barcode'], 'brand' => $p['brand'],
            'createdAt' => Clock::isoFromDb($p['createdAt']), 'updatedAt' => Clock::isoFromDb($p['updatedAt'])];
    }

    // ------------------------------------------------------------ representatives

    public static function byRep(array $f): array
    {
        $c = self::ctx($f);
        [$w, $p] = self::orderWhere($c);
        [$wi, $pi] = self::orderWhere($c, true);
        $orders = Db::all("SELECT o.orderTakerId AS id, e.name, COUNT(*) AS invoices, COUNT(DISTINCT o.customerId) AS customers, SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount,
                SUM(CASE WHEN o.repChannelId IS NULL THEN 1 ELSE 0 END) AS unclassified
            " . self::FROM_ORDERS . " LEFT JOIN btgt_employees e ON e.id = o.orderTakerId $w GROUP BY o.orderTakerId, e.name ORDER BY orderAmount DESC LIMIT 300", $p);
        $items = self::byKey(Db::all('SELECT o.orderTakerId AS id, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT i.productId) AS products ' . self::FROM_ITEMS . " $wi GROUP BY o.orderTakerId", $pi), 'id');
        $today = Clock::ubDay(Clock::now());
        $ids = array_values(array_filter(array_column($orders, 'id'), 'is_string'));
        $assignments = $ids ? Db::all('SELECT a.btgtEmployeeId, a.channelId, a.departmentId, ch.name AS channelName, d.name AS departmentName
                FROM btgt_employee_assignments a LEFT JOIN btgt_sales_channels ch ON ch.id = a.channelId LEFT JOIN btgt_sales_departments d ON d.id = a.departmentId
                WHERE a.btgtEmployeeId IN (' . Db::in($ids) . ') AND a.startDate <= ? AND (a.endDate IS NULL OR a.endDate >= ?) ORDER BY a.startDate DESC', [...$ids, $today, $today]) : [];
        return array_map(function ($r) use ($items, $assignments) {
            $i = $r['id'] !== null ? ($items[(string) $r['id']] ?? []) : ($items[''] ?? []);
            $ch = null;
            $dep = null;
            foreach ($assignments as $a) {
                if ($a['btgtEmployeeId'] === $r['id']) {
                    if ($ch === null && $a['channelId']) {
                        $ch = $a['channelName'];
                    }
                    if ($dep === null && $a['departmentId']) {
                        $dep = $a['departmentName'];
                    }
                }
            }
            return [
                'id' => self::sn($r['id']), 'name' => $r['name'] ? (string) $r['name'] : 'Тодорхойгүй', 'channel' => $ch, 'department' => $dep,
                'invoices' => self::n($r['invoices']), 'customers' => self::n($r['customers']), 'orderAmount' => self::n($r['orderAmount']), 'deliveredAmount' => self::n($r['deliveredAmount']),
                'unclassified' => self::n($r['unclassified']), 'qty' => self::n($i['qty'] ?? null), 'amount' => self::n($i['amount'] ?? null), 'products' => self::n($i['products'] ?? null),
            ];
        }, $orders);
    }

    // ------------------------------------------------------------ customers

    public static function byCustomer(array $f, int $page = 1, string $sort = 'amount', int $pageSize = self::PAGE_SIZE): array
    {
        $c = self::ctx($f);
        [$w, $p] = self::orderWhere($c, true);
        $order = match ($sort) { 'name' => 'c.name ASC', 'qty' => 'qty DESC', 'invoices' => 'invoices DESC', default => 'amount DESC' };
        $total = self::n(Db::value('SELECT COUNT(DISTINCT o.customerId) ' . self::FROM_ITEMS . " $w", $p));
        $rows = Db::all("SELECT c.id, c.name, c.code, c.address, COUNT(DISTINCT o.id) AS invoices, COUNT(DISTINCT i.productId) AS products,
                SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, MAX(o.orderDate) AS lastDate,
                MAX({$c['ch']}) AS ch, MAX({$c['src']}) AS src, COUNT(DISTINCT {$c['ch']}) AS channelCount
            " . self::FROM_ITEMS . " $w GROUP BY c.id, c.name, c.code, c.address ORDER BY $order, c.name ASC" . self::pageArgs($page, $pageSize), $p);
        $channels = self::channelList();
        return [
            'total' => $total,
            'pages' => max(1, (int) ceil($total / $pageSize)),
            'rows' => array_map(fn ($r) => [
                'id' => self::sn($r['id']), 'name' => $r['name'] ? (string) $r['name'] : 'Тодорхойгүй', 'code' => (string) ($r['code'] ?? ''), 'address' => (string) ($r['address'] ?? ''),
                'invoices' => self::n($r['invoices']), 'products' => self::n($r['products']), 'qty' => self::n($r['qty']), 'amount' => self::n($r['amount']), 'lastDate' => (string) ($r['lastDate'] ?? ''),
                // A customer whose orders fall into several channels in the period shows "Олон".
                'channel' => self::n($r['channelCount']) > 1 ? 'Олон суваг' : (self::channelName($channels, $r['ch']) ?? 'Ангилаагүй'),
                'source' => self::n($r['channelCount']) > 1 ? 'NONE' : (string) $r['src'],
            ], $rows),
        ];
    }

    public static function customerDrill(array $f, string $customerId): ?array
    {
        $customer = Db::one('SELECT * FROM btgt_customers WHERE id = ?', [$customerId]);
        if (!$customer) {
            return null;
        }
        $assignments = Db::all('SELECT a.*, ch.name AS channelName FROM btgt_customer_assignments a LEFT JOIN btgt_sales_channels ch ON ch.id = a.channelId WHERE a.customerId = ? ORDER BY a.startDate DESC', [$customerId]);
        $cf = $f;
        $cf['customerId'] = $customerId;
        $c = self::ctx($cf);
        [$w, $p] = self::orderWhere($c, true);
        $products = Db::all('SELECT p.id, p.code, p.name, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.id) AS invoices, MAX(o.orderDate) AS lastDate '
            . self::FROM_ITEMS . " $w GROUP BY p.id, p.code, p.name ORDER BY amount DESC LIMIT 200", $p);
        return [
            'customer' => [
                'id' => $customer['id'], 'externalKey' => $customer['externalKey'], 'externalId' => $customer['externalId'], 'code' => $customer['code'], 'name' => $customer['name'], 'address' => $customer['address'],
                'createdAt' => Clock::isoFromDb($customer['createdAt']), 'updatedAt' => Clock::isoFromDb($customer['updatedAt']),
                'assignments' => array_map(fn ($a) => ['id' => $a['id'], 'customerId' => $a['customerId'], 'channelId' => $a['channelId'], 'startDate' => $a['startDate'], 'endDate' => $a['endDate'],
                    'createdById' => $a['createdById'], 'createdAt' => Clock::isoFromDb($a['createdAt']), 'channel' => ['name' => $a['channelName']]], $assignments),
            ],
            'products' => array_map(fn ($r) => ['id' => (string) $r['id'], 'code' => (string) $r['code'], 'name' => (string) $r['name'], 'qty' => self::n($r['qty']), 'amount' => self::n($r['amount']), 'invoices' => self::n($r['invoices']), 'lastDate' => (string) ($r['lastDate'] ?? '')], $products),
            'invoices' => self::invoiceList($cf, 1, 50),
        ];
    }

    // ------------------------------------------------------------ invoices

    private static function nullableNum(mixed $v): float|int|null
    {
        return $v === null ? null : self::n($v);
    }

    public static function invoiceList(array $f, int $page = 1, int $pageSize = self::PAGE_SIZE): array
    {
        $c = self::ctx($f);
        [$w, $p] = self::orderWhere($c);
        $total = self::n(Db::value('SELECT COUNT(*) ' . self::FROM_ORDERS . " $w", $p));
        $channels = self::channelList();
        $rows = Db::all("SELECT o.id, o.invoiceNumber, o.orderDate, o.paymentMethod, o.status, o.orderAmount, o.deliveredAmount, o.returnAmount, o.invoiceAmount, o.invoiceQty, o.detailStatus,
                c.name AS customer, c.code AS customerCode, et.name AS orderTaker, ed.name AS deliveryPerson, s.externalId AS shipment, s.branch,
                {$c['ch']} AS ch, {$c['src']} AS src
            " . self::FROM_ORDERS . " LEFT JOIN btgt_employees et ON et.id = o.orderTakerId LEFT JOIN btgt_employees ed ON ed.id = o.deliveryPersonId
            $w ORDER BY o.orderDate DESC, o.invoiceNumber DESC, o.id ASC" . self::pageArgs($page, $pageSize), $p);
        return [
            'total' => $total,
            'pages' => max(1, (int) ceil($total / $pageSize)),
            'rows' => array_map(fn ($r) => [
                'id' => (string) $r['id'],
                'invoiceNumber' => $r['invoiceNumber'] ? (string) $r['invoiceNumber'] : '—',
                'orderDate' => $r['orderDate'] === '0000-00-00' ? 'Огноогүй' : (string) $r['orderDate'],
                'paymentMethod' => (string) ($r['paymentMethod'] ?? ''),
                'status' => (string) ($r['status'] ?? ''),
                'orderAmount' => self::nullableNum($r['orderAmount']),
                'deliveredAmount' => self::nullableNum($r['deliveredAmount']),
                'returnAmount' => self::nullableNum($r['returnAmount']),
                'invoiceAmount' => self::nullableNum($r['invoiceAmount']),
                'invoiceQty' => self::nullableNum($r['invoiceQty']),
                'detailStatus' => (string) $r['detailStatus'],
                'customer' => $r['customer'] ? (string) $r['customer'] : '—',
                'customerCode' => (string) ($r['customerCode'] ?? ''),
                'orderTaker' => $r['orderTaker'] ? (string) $r['orderTaker'] : '—',
                'deliveryPerson' => $r['deliveryPerson'] ? (string) $r['deliveryPerson'] : '—',
                'shipment' => (string) ($r['shipment'] ?? ''),
                'branch' => (string) ($r['branch'] ?? ''),
                'channel' => self::channelName($channels, $r['ch']) ?? 'Ангилаагүй',
                'source' => (string) $r['src'],
            ], $rows),
        ];
    }

    private static function employeeRow(?array $e): ?array
    {
        return $e ? ['id' => $e['id'], 'externalKey' => $e['externalKey'], 'externalId' => $e['externalId'], 'name' => $e['name'], 'employeeId' => $e['employeeId'],
            'createdAt' => Clock::isoFromDb($e['createdAt']), 'updatedAt' => Clock::isoFromDb($e['updatedAt'])] : null;
    }

    public static function invoiceDetail(string $id, string $mode): ?array
    {
        $o = Db::one('SELECT * FROM btgt_orders WHERE id = ?', [$id]);
        if (!$o) {
            return null;
        }
        $customer = $o['customerId'] ? Db::one('SELECT * FROM btgt_customers WHERE id = ?', [$o['customerId']]) : null;
        $taker = $o['orderTakerId'] ? Db::one('SELECT * FROM btgt_employees WHERE id = ?', [$o['orderTakerId']]) : null;
        $delivery = $o['deliveryPersonId'] ? Db::one('SELECT * FROM btgt_employees WHERE id = ?', [$o['deliveryPersonId']]) : null;
        $shipment = $o['shipmentId'] ? Db::one('SELECT externalId, branch, distributor, vehicle, shipDate, locked FROM btgt_shipments WHERE id = ?', [$o['shipmentId']]) : null;
        $items = Db::all('SELECT i.*, p.code, p.name, p.barcode FROM btgt_order_items i JOIN btgt_products p ON p.id = i.productId WHERE i.orderId = ? ORDER BY i.lineNo ASC', [$id]);
        $channels = self::channelList();
        $name = fn (?string $cid) => $cid ? self::channelName($channels, $cid) : null;
        $effective = $mode === 'CUSTOMER' ? $o['customerChannelId'] : ($mode === 'REPRESENTATIVE' ? $o['repChannelId'] : ($o['customerChannelId'] ?? $o['repChannelId']));
        $source = $effective ? (($effective === $o['customerChannelId'] && $mode !== 'REPRESENTATIVE') ? 'CUSTOMER' : 'REPRESENTATIVE') : 'NONE';
        $order = [];
        foreach ($o as $k => $v) {
            $order[$k] = in_array($k, ['invoiceAt', 'detailFetchedAt', 'createdAt', 'updatedAt'], true) ? Clock::isoFromDb($v) : $v;
        }
        $order['customer'] = $customer ? ['id' => $customer['id'], 'externalKey' => $customer['externalKey'], 'externalId' => $customer['externalId'], 'code' => $customer['code'], 'name' => $customer['name'], 'address' => $customer['address'],
            'createdAt' => Clock::isoFromDb($customer['createdAt']), 'updatedAt' => Clock::isoFromDb($customer['updatedAt'])] : null;
        $order['orderTaker'] = self::employeeRow($taker);
        $order['deliveryPerson'] = self::employeeRow($delivery);
        $order['shipment'] = $shipment ? $shipment + [] : null;
        if ($order['shipment']) {
            $order['shipment']['locked'] = $shipment['locked'] === null ? null : (bool) $shipment['locked'];
        }
        $order['items'] = array_map(fn ($i) => ['id' => $i['id'], 'orderId' => $i['orderId'], 'lineNo' => (int) $i['lineNo'], 'productId' => $i['productId'], 'packageSize' => $i['packageSize'],
            'boxQty' => $i['boxQty'], 'looseQty' => $i['looseQty'], 'totalQty' => $i['totalQty'], 'unitPrice' => $i['unitPrice'], 'lineTotal' => $i['lineTotal'],
            'product' => ['code' => $i['code'], 'name' => $i['name'], 'barcode' => $i['barcode']]], $items);
        return ['order' => $order, 'customerChannel' => $name($o['customerChannelId']), 'repChannel' => $name($o['repChannelId']), 'channel' => $name($effective) ?? 'Ангилаагүй', 'source' => $source];
    }

    // ------------------------------------------------------------ filter options

    public static function filterOptions(): array
    {
        $col = fn (string $sql) => array_values(array_filter(array_map(fn ($r) => (string) array_values($r)[0], Db::all($sql)), fn ($v) => $v !== ''));
        return [
            'channels' => self::channelList(),
            'departments' => Db::all('SELECT id, name FROM btgt_sales_departments WHERE isActive = 1 ORDER BY name ASC'),
            'reps' => Db::all('SELECT e.id, e.name FROM btgt_employees e WHERE EXISTS (SELECT 1 FROM btgt_orders o WHERE o.orderTakerId = e.id) ORDER BY e.name ASC LIMIT 500'),
            'delivery' => Db::all('SELECT e.id, e.name FROM btgt_employees e WHERE EXISTS (SELECT 1 FROM btgt_orders o WHERE o.deliveryPersonId = e.id) ORDER BY e.name ASC LIMIT 500'),
            'branches' => $col('SELECT DISTINCT branch FROM btgt_shipments WHERE branch IS NOT NULL ORDER BY branch ASC LIMIT 100'),
            'payments' => $col('SELECT DISTINCT paymentMethod FROM btgt_orders WHERE paymentMethod IS NOT NULL ORDER BY paymentMethod ASC LIMIT 50'),
            'statuses' => $col('SELECT DISTINCT status FROM btgt_orders WHERE status IS NOT NULL ORDER BY status ASC LIMIT 50'),
            'brands' => $col('SELECT DISTINCT brand FROM btgt_products WHERE brand IS NOT NULL ORDER BY brand ASC LIMIT 200'),
        ];
    }

    public static function lastSyncInfo(): array
    {
        $conn = Db::one("SELECT lastSyncAt, syncedThrough FROM btgt_connection WHERE id = 'default'");
        $active = Db::one("SELECT id, dateFrom, dateTo FROM btgt_sync_jobs WHERE status IN ('PENDING', 'RUNNING') ORDER BY createdAt ASC LIMIT 1");
        $last = Db::one("SELECT status, finishedAt, dateFrom, dateTo FROM btgt_sync_jobs WHERE status IN ('COMPLETED', 'PARTIAL', 'FAILED') ORDER BY finishedAt DESC LIMIT 1");
        if ($last) {
            $last['finishedAt'] = Clock::isoFromDb($last['finishedAt']);
        }
        return ['lastSyncAt' => Clock::isoFromDb($conn['lastSyncAt'] ?? null), 'syncedThrough' => $conn['syncedThrough'] ?? null, 'active' => $active, 'last' => $last];
    }
}
