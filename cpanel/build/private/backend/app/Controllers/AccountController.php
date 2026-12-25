<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Actor;
use App\Http\Request;
use App\Http\Response;
use App\Push\PushConfig;
use App\Support\Clock;
use App\Support\Db;

/** Layout data and the account page (src/app/(app)/layout.tsx, account/page.tsx). */
final class AccountController
{
    /** Badges and the sidebar detail line for the employee shell. */
    public static function shell(Request $req): Response
    {
        /** @var Actor $u */
        $u = $req->attrs['actor'];
        $pending = $u->isManager() ? (int) Db::value("SELECT COUNT(*) FROM requests WHERE recipientId = ? AND status = 'PENDING'", [$u->id]) : 0;
        $me = Db::one('SELECT e.position, d.name AS dept FROM employees e LEFT JOIN departments d ON d.id = e.departmentId WHERE e.id = ?', [$u->id]);
        $unread = (int) Db::value('SELECT COUNT(*) FROM inbox_notifications WHERE employeeId = ? AND readAt IS NULL', [$u->id]);
        $detail = implode(' · ', array_values(array_filter([$me['dept'] ?? null, $me['position'] ?? null])));
        return Response::json(['pendingRequests' => $pending, 'unread' => $unread, 'detail' => $detail]);
    }

    public static function managementMe(Request $req): Response
    {
        /** @var Actor $u */
        $u = $req->attrs['actor'];
        return Response::json(['position' => Db::value('SELECT position FROM employees WHERE id = ?', [$u->id])]);
    }

    public static function account(Request $req): Response
    {
        /** @var Actor $u */
        $u = $req->attrs['actor'];
        $me = Db::one(
            'SELECT e.fullName, e.position, e.loginName, e.email, d.name AS department, m.fullName AS manager
             FROM employees e LEFT JOIN departments d ON d.id = e.departmentId LEFT JOIN employees m ON m.id = e.managerId WHERE e.id = ?',
            [$u->id],
        );
        $since = Clock::db(Clock::now()->modify('-30 days'));
        $devices = Db::all(
            'SELECT id, deviceLabel, createdAt, lastSuccessAt, isActive FROM push_subscriptions
             WHERE employeeId = ? AND (isActive = 1 OR revokedAt > ?) ORDER BY isActive DESC, lastSeenAt DESC LIMIT 20',
            [$u->id, $since],
        );
        return Response::json([
            'me' => $me,
            'roles' => array_values(array_filter($u->roles, fn ($r) => $r !== 'EMPLOYEE')),
            'isAdmin' => $u->isAdmin(),
            'push' => PushConfig::publicView(),
            'userId' => $u->id,
            'devices' => array_map(fn ($d) => [
                'id' => $d['id'],
                'label' => $d['deviceLabel'] ?? 'Төхөөрөмж',
                'createdAt' => Clock::isoFromDb($d['createdAt']),
                'lastSuccessAt' => Clock::isoFromDb($d['lastSuccessAt']),
                'active' => (bool) $d['isActive'],
            ], $devices),
        ]);
    }
}
