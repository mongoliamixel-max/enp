<?php

declare(strict_types=1);

namespace App\Notifications;

use App\Support\Links;
use App\Support\Settings;

/**
 * Event notification rules (src/server/notifications/rules.ts): per business
 * event on/off, channel and optional text override, stored as JSON in
 * system_settings["notify.eventRules"]. Default = enabled, Timely only.
 */
final class Rules
{
    public const EVENTS = [
        'TASK_ASSIGNED', 'TASK_UPDATED', 'TASK_CANCELLED', 'TASK_REVIEW', 'TASK_RETURNED',
        'TASK_DUE_SOON', 'TASK_OVERDUE', 'REQUEST_NEW', 'REQUEST_APPROVED', 'REQUEST_REJECTED',
    ];

    public const INFO = [
        'TASK_ASSIGNED' => ['label' => 'Ажил оноосон / шилжүүлсэн (TASK_ASSIGNED)', 'who' => 'Оноогдсон ажилтан'],
        'TASK_UPDATED' => ['label' => 'Ажлын мэдээлэл өөрчлөгдсөн (TASK_UPDATED)', 'who' => 'Оноогдсон ажилтнууд'],
        'TASK_CANCELLED' => ['label' => 'Ажил цуцлагдсан', 'who' => 'Оноогдсон ажилтнууд'],
        'TASK_REVIEW' => ['label' => 'Ажил дууссан — хянах (TASK_COMPLETED)', 'who' => 'Ажил үүсгэсэн менежер'],
        'TASK_RETURNED' => ['label' => 'Ажлыг дахин хийлгэхээр буцаасан', 'who' => 'Оноогдсон ажилтан'],
        'TASK_DUE_SOON' => ['label' => 'Хугацаа дуусах гэж байна (TASK_DUE_SOON)', 'who' => 'Оноогдсон ажилтан'],
        'TASK_OVERDUE' => ['label' => 'Хугацаа хэтэрсэн (TASK_OVERDUE)', 'who' => 'Оноогдсон ажилтан'],
        'REQUEST_NEW' => ['label' => 'Хүсэлт шийдвэрлэх шаардлагатай (REQUEST_APPROVAL_REQUIRED)', 'who' => 'Хүсэлт хүлээн авах менежер'],
        'REQUEST_APPROVED' => ['label' => 'Хүсэлт зөвшөөрөгдсөн', 'who' => 'Хүсэлт илгээсэн ажилтан'],
        'REQUEST_REJECTED' => ['label' => 'Хүсэлт татгалзагдсан', 'who' => 'Хүсэлт илгээсэн ажилтан'],
    ];

    public static function isEvent(string $v): bool
    {
        return in_array($v, self::EVENTS, true);
    }

    /** @return array<string,array{enabled:bool,channel:string,title:?string,body:?string}> */
    public static function parse(string $raw): array
    {
        $data = json_decode($raw !== '' ? $raw : '{}', true);
        if (!is_array($data) || array_is_list($data) && $data !== []) {
            $data = [];
        }
        $out = [];
        foreach (self::EVENTS as $e) {
            $r = is_array($data[$e] ?? null) ? $data[$e] : [];
            $title = is_string($r['title'] ?? null) ? trim($r['title']) : '';
            $body = is_string($r['body'] ?? null) ? trim($r['body']) : '';
            $out[$e] = [
                'enabled' => is_bool($r['enabled'] ?? null) ? $r['enabled'] : true,
                'channel' => is_string($r['channel'] ?? null) && Links::isChannel($r['channel']) ? $r['channel'] : 'TIMELY',
                'title' => $title !== '' ? mb_substr($title, 0, 120) : null,
                'body' => $body !== '' ? mb_substr($body, 0, 500) : null,
            ];
        }
        return $out;
    }

    public static function all(): array
    {
        return self::parse(Settings::get('notify.eventRules'));
    }

    public static function save(string $event, array $rule, string $actorId): void
    {
        $all = self::all();
        $all[$event] = $rule;
        Settings::set('notify.eventRules', (string) json_encode($all, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $actorId);
    }

    /** @return array{title:string,body:string} */
    public static function text(string $event, array $rule): array
    {
        $tpl = Templates::ALL[$event];
        return ['title' => $rule['title'] ?? $tpl['title'], 'body' => $rule['body'] ?? $tpl['body']];
    }
}
