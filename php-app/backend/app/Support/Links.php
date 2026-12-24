<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Safe in-app paths (port of src/lib/notify-links.ts): open-redirect protection
 * for notification deep links and the login `next` parameter.
 */
final class Links
{
    public const CHANNELS = ['TIMELY', 'WEB_PUSH', 'BOTH'];

    /** Route patterns a notification / login return may open (the real SPA routes). */
    private const ROUTES = [
        '#^/$#',
        '#^/tasks$#',
        '#^/tasks/[A-Za-z0-9-]{1,64}$#',
        '#^/requests$#',
        '#^/notifications$#',
        '#^/account$#',
        '#^/account/password$#',
        '#^/n/[A-Za-z0-9-]{1,64}$#',
        '#^/management(/[A-Za-z0-9-]{1,64}){0,3}$#',
    ];

    public static function isChannel(string $v): bool
    {
        return in_array($v, self::CHANNELS, true);
    }

    public static function safeAppPath(?string $raw): ?string
    {
        if (!is_string($raw)) {
            return null;
        }
        // Only whitespace is trimmed (PHP trim() would also strip NUL, which must be rejected).
        $v = trim($raw, " \t\n\r\v\f");
        if (!str_starts_with($v, '/') || str_starts_with($v, '//') || strlen($v) > 300) {
            return null;
        }
        if (preg_match('/[\\\\\s\x00-\x1f\x7f]/', $v) || preg_match('/%2f|%5c|%00/i', $v)) {
            return null;
        }
        $hashPos = strpos($v, '#');
        $hash = $hashPos === false ? null : substr($v, $hashPos + 1);
        $pathAndQuery = $hashPos === false ? $v : substr($v, 0, $hashPos);
        if ($hash !== null && !preg_match('/^[A-Za-z0-9_-]{0,64}$/', $hash)) {
            return null;
        }
        $q = strpos($pathAndQuery, '?');
        $path = $q === false ? $pathAndQuery : substr($pathAndQuery, 0, $q);
        $query = $q === false ? '' : substr($pathAndQuery, $q + 1);
        $ok = false;
        foreach (self::ROUTES as $r) {
            if (preg_match($r, $path)) {
                $ok = true;
                break;
            }
        }
        if (!$ok || !preg_match('/^[A-Za-z0-9_=&%.-]{0,200}$/', $query)) {
            return null;
        }
        return $path . ($query !== '' ? "?$query" : '') . ($hash ? "#$hash" : '');
    }

    public static function safeNext(?string $raw): string
    {
        return self::safeAppPath($raw) ?? '/';
    }

    /** Default destination of an event notification (linkFor). */
    public static function linkFor(string $event, ?string $entityType = null, ?string $entityId = null): string
    {
        $id = ($entityId !== null && preg_match('/^[A-Za-z0-9-]{1,64}$/', $entityId)) ? $entityId : null;
        if ($entityType === 'TASK') {
            return $id ? "/tasks/$id" : '/tasks';
        }
        if ($entityType === 'REQUEST') {
            return $event === 'REQUEST_NEW' ? '/requests?tab=inbox' : '/requests?tab=mine';
        }
        return '/notifications';
    }
}
