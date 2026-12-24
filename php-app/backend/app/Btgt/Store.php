<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Clock;
use App\Support\Db;
use App\Support\Uuid;

/**
 * Idempotent persistence of parsed BTGT data (src/server/btgt/store.ts).
 * Everything is keyed by the upstream identifier; invoice lines are replaced
 * inside one transaction.
 */
final class Store
{
    private static function cut(?string $s, int $n): ?string
    {
        return $s !== null && $s !== '' ? mb_substr($s, 0, $n) : null;
    }

    /**
     * Find-or-create by a unique column (Prisma upsert). $update is applied to an existing row.
     * @return string id
     */
    private static function upsert(string $table, string $keyCol, string $key, array $create, array $update, bool $touch): string
    {
        $id = Db::value("SELECT id FROM `$table` WHERE `$keyCol` = ?", [$key]);
        if ($id) {
            if ($update) {
                Db::update($table, $update, ['id' => $id], $touch);
            }
            return (string) $id;
        }
        $now = Clock::db();
        $row = ['id' => Uuid::v4(), $keyCol => $key] + $create + ['createdAt' => $now];
        if ($touch) {
            $row['updatedAt'] = $now;
        }
        try {
            Db::insert($table, $row);
            return $row['id'];
        } catch (\Throwable $e) {
            if (!Db::isUniqueViolation($e)) {
                throw $e;
            }
            $id = (string) Db::value("SELECT id FROM `$table` WHERE `$keyCol` = ?", [$key]);
            if ($update) {
                Db::update($table, $update, ['id' => $id], $touch);
            }
            return $id;
        }
    }

    public static function upsertEmployee(?string $name): ?string
    {
        $n = trim((string) $name);
        if ($n === '') {
            return null;
        }
        return self::upsert('btgt_employees', 'externalKey', 'name:' . Parse::nameKey($n), ['name' => mb_substr($n, 0, 191)], [], true);
    }

    public static function customerKey(array $r): ?string
    {
        if (!empty($r['customerId']) && preg_match('/^[A-Za-z0-9_-]{1,60}$/', $r['customerId'])) {
            return 'id:' . $r['customerId'];
        }
        if (!empty($r['customerCode'])) {
            return 'code:' . mb_substr($r['customerCode'], 0, 180);
        }
        if (!empty($r['customerName'])) {
            return 'name:' . Parse::nameKey($r['customerName']);
        }
        return null;
    }

    public static function upsertCustomer(array $r): ?string
    {
        $key = self::customerKey($r);
        if ($key === null) {
            return null;
        }
        $name = mb_substr($r['customerName'] ?: ($r['customerCode'] ?: 'Нэргүй'), 0, 255);
        $update = ['name' => $name] + (!empty($r['customerCode']) ? ['code' => self::cut($r['customerCode'], 64)] : []);
        return self::upsert('btgt_customers', 'externalKey', $key, ['externalId' => self::cut($r['customerId'] ?? null, 64), 'code' => self::cut($r['customerCode'] ?? null, 64), 'name' => $name], $update, true);
    }

    /** @return list<array{id:string,externalId:string,detailPath:?string,locked:?bool,detailStatus:string}> */
    public static function upsertShipments(array $rows): array
    {
        $out = [];
        foreach ($rows as $s) {
            $data = [
                'sourceSalesId' => $s['sourceSalesId'],
                'salesperson' => self::cut($s['salesperson'], 191),
                'closedAt' => $s['closedAt'],
                'shipDate' => $s['shipDate'],
                'orderAmount' => $s['orderAmount'],
                'ton' => $s['ton'],
                'boxQty' => $s['boxQty'],
                'productQty' => $s['productQty'],
                'deliveryAmount' => $s['deliveryAmount'],
                'branch' => self::cut($s['branch'], 191),
                'closingEmployee' => self::cut($s['closingEmployee'], 191),
                'vehicle' => self::cut($s['vehicle'], 120),
                'distributor' => self::cut($s['distributor'], 191),
                'driver' => self::cut($s['driver'], 191),
                'locked' => $s['locked'] === null ? null : (int) $s['locked'],
                'detailPath' => $s['detailPath'],
                'links' => json_encode($s['links'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                'lastSyncedAt' => Clock::db(),
            ];
            $id = self::upsert('btgt_shipments', 'externalId', $s['externalId'], $data + ['detailStatus' => $s['detailPath'] ? 'PENDING' : 'NO_LINK'], $data, false);
            $row = Db::one('SELECT id, externalId, detailPath, locked, detailStatus FROM btgt_shipments WHERE id = ?', [$id]);
            $row['locked'] = $row['locked'] === null ? null : (bool) $row['locked'];
            $out[] = $row;
        }
        return $out;
    }

    /** Save the customer orders of one shipment. Returns the orders that need their invoice fetched. */
    public static function upsertShipmentOrders(string $shipmentId, array $rows, ?string $fallbackDate): array
    {
        $out = [];
        foreach ($rows as $r) {
            $data = [
                'shipmentId' => $shipmentId,
                'invoiceNumber' => self::cut($r['invoiceNumber'], 64),
                'customerId' => self::upsertCustomer($r),
                'orderTakerId' => self::upsertEmployee($r['orderTaker']),
                'deliveryPersonId' => self::upsertEmployee($r['deliveryPerson']),
                'orderDate' => $r['orderDate'] ?? $fallbackDate ?? '1970-01-01',
                'paymentMethod' => self::cut($r['paymentMethod'], 64),
                'status' => self::cut($r['status'], 64),
                'orderAmount' => $r['orderAmount'],
                'deliveredAmount' => $r['deliveredAmount'],
                'returnAmount' => $r['returnAmount'],
                'viewPath' => $r['viewPath'],
            ];
            $id = self::upsert('btgt_orders', 'externalId', $r['externalId'], $data, $data, true);
            $out[] = Db::one('SELECT id, viewPath, detailStatus FROM btgt_orders WHERE id = ?', [$id]);
        }
        Classify::reclassify(['orderIds' => array_column($out, 'id')]);
        return $out;
    }

    /**
     * Store a parsed invoice: products upserted by code, lines replaced
     * atomically. An unchanged invoice (same content hash) is not rewritten.
     */
    public static function saveInvoice(string $orderId, array $inv): string
    {
        $order = Db::one('SELECT contentHash, detailStatus, deliveryPersonId, customerId FROM btgt_orders WHERE id = ?', [$orderId]);
        if (!$order) {
            throw new \RuntimeException('order not found');
        }
        if ($order['detailStatus'] === 'DONE' && $order['contentHash'] === $inv['contentHash']) {
            Db::update('btgt_orders', ['detailFetchedAt' => Clock::db(), 'lastError' => null], ['id' => $orderId], true);
            return 'UNCHANGED';
        }
        $deliveryPersonId = $order['deliveryPersonId'] ?? self::upsertEmployee($inv['deliveryPerson']);
        Db::transaction(function () use ($orderId, $inv, $order, $deliveryPersonId) {
            $productIds = [];
            foreach ($inv['lines'] as $l) {
                $update = ['name' => mb_substr($l['productName'], 0, 255)]
                    + ($l['packageSize'] ? ['packageSize' => $l['packageSize']] : [])
                    + ($l['barcode'] ? ['barcode' => $l['barcode']] : []);
                $productIds[] = self::upsert('btgt_products', 'code', mb_substr($l['productCode'], 0, 64), [
                    'name' => mb_substr($l['productName'], 0, 255), 'packageSize' => $l['packageSize'], 'barcode' => $l['barcode'],
                ], $update, true);
            }
            Db::run('DELETE FROM btgt_order_items WHERE orderId = ?', [$orderId]);
            foreach ($inv['lines'] as $i => $l) {
                Db::insert('btgt_order_items', [
                    'orderId' => $orderId, 'lineNo' => $l['lineNo'], 'productId' => $productIds[$i], 'packageSize' => $l['packageSize'],
                    'boxQty' => $l['boxQty'], 'looseQty' => $l['looseQty'], 'totalQty' => $l['totalQty'], 'unitPrice' => $l['unitPrice'], 'lineTotal' => $l['lineTotal'],
                ]);
            }
            $data = [];
            if ($inv['invoiceNumber']) {
                $data['invoiceNumber'] = mb_substr($inv['invoiceNumber'], 0, 64);
            }
            if ($inv['paymentMethod']) {
                $data['paymentMethod'] = mb_substr($inv['paymentMethod'], 0, 64);
            }
            $data += [
                'invoiceAt' => $inv['invoiceAt'],
                'invoiceAmount' => $inv['printedAmount'] ?? $inv['totalAmount'],
                'invoiceQty' => $inv['printedQty'] ?? $inv['totalQty'],
                'deliveryPersonId' => $deliveryPersonId,
                'contentHash' => $inv['contentHash'],
                'detailStatus' => 'DONE',
                'detailFetchedAt' => Clock::db(),
                'lastError' => $inv['warnings'] ? mb_substr(implode('; ', $inv['warnings']), 0, 500) : null,
            ];
            Db::update('btgt_orders', $data, ['id' => $orderId], true);
            if ($order['customerId'] && $inv['customerAddress']) {
                Db::update('btgt_customers', ['address' => mb_substr($inv['customerAddress'], 0, 500)], ['id' => $order['customerId']], true);
            }
        });
        return $order['contentHash'] ? 'UPDATED' : 'CREATED';
    }
}
