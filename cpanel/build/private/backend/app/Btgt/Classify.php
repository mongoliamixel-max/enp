<?php

declare(strict_types=1);

namespace App\Btgt;

use App\Support\Clock;
use App\Support\Db;

/**
 * Sales channel classification (src/server/btgt/classify.ts). Channels are
 * NEVER inferred from names: only administrator assignments (with effective
 * dates) count. Resolved onto each order so reports are plain SQL.
 */
final class Classify
{
    public const MODES = ['AUTO', 'CUSTOMER', 'REPRESENTATIVE'];
    public const MODE_LABELS = [
        'AUTO' => 'Харилцагчийн суваг, үгүй бол ХТ-ийн суваг',
        'CUSTOMER' => 'Зөвхөн харилцагчийн суваг',
        'REPRESENTATIVE' => 'Зөвхөн худалдааны төлөөлөгчийн суваг',
    ];
    public const SOURCE_LABELS = ['CUSTOMER' => 'Харилцагчаар', 'REPRESENTATIVE' => 'ХТ-өөр', 'NONE' => 'Ангилаагүй'];
    public const UNCLASSIFIED_CODE = 'UNCLASSIFIED';

    public static function isMode(string $v): bool
    {
        return in_array($v, self::MODES, true);
    }

    /** @return array{channelId:?string,source:string} */
    public static function resolve(string $mode, ?string $customerChannelId, ?string $repChannelId): array
    {
        if ($mode !== 'REPRESENTATIVE' && $customerChannelId) {
            return ['channelId' => $customerChannelId, 'source' => 'CUSTOMER'];
        }
        if ($mode !== 'CUSTOMER' && $repChannelId) {
            return ['channelId' => $repChannelId, 'source' => 'REPRESENTATIVE'];
        }
        return ['channelId' => null, 'source' => 'NONE'];
    }

    /** The assignment in force on $day (latest start wins; ties: newest record). */
    public static function effective(array $rows, string $day, string $field = 'channelId'): ?array
    {
        $hits = array_values(array_filter($rows, fn ($a) => !empty($a[$field]) && $a['startDate'] <= $day && (empty($a['endDate']) || $a['endDate'] >= $day)));
        usort($hits, fn ($a, $b) => $a['startDate'] === $b['startDate'] ? strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')) : strcmp($b['startDate'], $a['startDate']));
        return $hits[0] ?? null;
    }

    public static function unclassifiedChannelId(): string
    {
        $id = Db::value('SELECT id FROM btgt_sales_channels WHERE code = ?', [self::UNCLASSIFIED_CODE]);
        if ($id) {
            return (string) $id;
        }
        try {
            Db::insert('btgt_sales_channels', ['id' => 'btgt-channel-unclassified', 'code' => self::UNCLASSIFIED_CODE, 'name' => 'Ангилаагүй', 'sortOrder' => 999, 'isSystem' => 1, 'createdAt' => Clock::db()]);
        } catch (\Throwable $e) {
            if (!Db::isUniqueViolation($e)) {
                throw $e;
            }
        }
        return (string) Db::value('SELECT id FROM btgt_sales_channels WHERE code = ?', [self::UNCLASSIFIED_CODE]);
    }

    /** SQL expression (alias o = btgt_orders) for the effective channel id (id embedded as a quoted literal). */
    public static function channelExpr(string $mode, string $unclassifiedId): string
    {
        $u = Db::pdo()->quote($unclassifiedId);
        return match ($mode) {
            'CUSTOMER' => "COALESCE(o.customerChannelId, $u)",
            'REPRESENTATIVE' => "COALESCE(o.repChannelId, $u)",
            default => "COALESCE(o.customerChannelId, o.repChannelId, $u)",
        };
    }

    public static function sourceExpr(string $mode): string
    {
        return match ($mode) {
            'CUSTOMER' => "CASE WHEN o.customerChannelId IS NOT NULL THEN 'CUSTOMER' ELSE 'NONE' END",
            'REPRESENTATIVE' => "CASE WHEN o.repChannelId IS NOT NULL THEN 'REPRESENTATIVE' ELSE 'NONE' END",
            default => "CASE WHEN o.customerChannelId IS NOT NULL THEN 'CUSTOMER' WHEN o.repChannelId IS NOT NULL THEN 'REPRESENTATIVE' ELSE 'NONE' END",
        };
    }

    /** Recompute the resolved classification of orders (all, or one customer / representative / list). */
    public static function reclassify(array $scope = []): int
    {
        $where = '1 = 1';
        $params = [];
        if (!empty($scope['customerId'])) {
            $where = 'o.customerId = ?';
            $params = [$scope['customerId']];
        } elseif (!empty($scope['btgtEmployeeId'])) {
            $where = 'o.orderTakerId = ?';
            $params = [$scope['btgtEmployeeId']];
        } elseif (array_key_exists('orderIds', $scope)) {
            if (!$scope['orderIds']) {
                return 0;
            }
            $where = 'o.id IN (' . Db::in($scope['orderIds']) . ')';
            $params = array_values($scope['orderIds']);
        }
        return Db::run("UPDATE btgt_orders o SET
              o.customerChannelId = (
                SELECT a.channelId FROM btgt_customer_assignments a
                WHERE a.customerId = o.customerId AND a.startDate <= o.orderDate AND (a.endDate IS NULL OR a.endDate >= o.orderDate)
                ORDER BY a.startDate DESC, a.createdAt DESC LIMIT 1),
              o.repChannelId = (
                SELECT a.channelId FROM btgt_employee_assignments a
                WHERE a.btgtEmployeeId = o.orderTakerId AND a.channelId IS NOT NULL AND a.startDate <= o.orderDate AND (a.endDate IS NULL OR a.endDate >= o.orderDate)
                ORDER BY a.startDate DESC, a.createdAt DESC LIMIT 1),
              o.repDepartmentId = (
                SELECT a.departmentId FROM btgt_employee_assignments a
                WHERE a.btgtEmployeeId = o.orderTakerId AND a.departmentId IS NOT NULL AND a.startDate <= o.orderDate AND (a.endDate IS NULL OR a.endDate >= o.orderDate)
                ORDER BY a.startDate DESC, a.createdAt DESC LIMIT 1)
            WHERE $where", $params)->rowCount();
    }
}
