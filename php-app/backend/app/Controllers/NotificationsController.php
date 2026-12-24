<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Actor;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Integrations\Timely\Service as Timely;
use App\Notifications\Outbox;
use App\Notifications\Rules;
use App\Notifications\Schedules;
use App\Notifications\Templates;
use App\Push\PushConfig;
use App\Push\WebPush;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Links;
use App\Support\Settings;
use App\Support\Uuid;

/**
 * Management → Notification Center (src/app/management/notifications/* and
 * the notification part of actions/admin.ts). Push endpoints and keys are
 * never returned.
 */
final class NotificationsController
{
    private static function actor(Request $req): Actor
    {
        return $req->attrs['actor'];
    }

    private static function pageOf(?string $v, int $pages): int
    {
        $n = $v !== null && preg_match('/^\s*-?\d+/', $v) ? (int) $v : 1;
        return max(1, min($n, max(1, $pages)));
    }

    private static function messageInput(Request $req): array
    {
        return [
            'title' => $req->str('title', 5000),
            'body' => $req->str('body', 10000),
            'recipientIds' => $req->list('recipients', 5000),
            'confirmCount' => trim($req->str('confirmCount', 10)) !== '' ? trim($req->str('confirmCount', 10)) : null,
            'repeat' => $req->str('repeat') ?: 'ONCE',
            'date' => $req->str('date', 10),
            'time' => $req->str('time', 5),
            'weekdays' => $req->list('weekdays'),
            'extraTimes' => $req->str('extraTimes', 200),
            'monthDays' => $req->str('monthDays', 200),
            'intervalMinutes' => $req->str('intervalMinutes', 10),
            'endDate' => $req->str('endDate', 10),
            'channel' => $req->str('channel') ?: 'TIMELY',
            'link' => $req->str('link', 400),
            'category' => $req->str('category', 60),
            'departmentIds' => $req->list('departments'),
            'roleCodes' => array_values(array_filter($req->list('roles'), fn ($r) => in_array($r, ['SYSTEM_ADMIN', 'MANAGER', 'EMPLOYEE'], true))),
            'allEmployees' => $req->boolField('allEmployees'),
        ];
    }

    // ------------------------------------------------------------------ pages

    public static function center(Request $req): Response
    {
        $raw = $req->query('tab');
        $tab = $raw === 'recurring' || $raw === 'failed' ? $raw : 'scheduled';
        $since = Clock::db(Clock::now()->modify('-30 days'));
        $out = [
            'tab' => $tab,
            'onceCount' => (int) Db::value("SELECT COUNT(*) FROM scheduled_notifications WHERE `repeat` = 'ONCE' AND status IN ('ACTIVE','PAUSED')"),
            'recurringCount' => (int) Db::value("SELECT COUNT(*) FROM scheduled_notifications WHERE `repeat` <> 'ONCE' AND status IN ('ACTIVE','PAUSED')"),
        ];
        $groups = Db::all("SELECT batchId, COUNT(*) AS n FROM notifications WHERE status = 'FAILED' AND createdAt >= ? GROUP BY batchId", [$since]);
        $out['failedCount'] = count($groups);
        if ($tab === 'failed') {
            $counts = array_column($groups, 'n', 'batchId');
            $ids = array_values(array_filter(array_keys($counts), fn ($x) => $x !== '' && $x !== null));
            $samples = [];
            if ($ids) {
                // Latest FAILED row per batch.
                $rows = Db::all("SELECT batchId, title, eventType, statusNote, createdAt, retryable FROM notifications WHERE batchId IN (" . Db::in($ids) . ") AND status = 'FAILED' ORDER BY createdAt DESC", $ids);
                foreach ($rows as $r) {
                    if (!isset($samples[$r['batchId']])) {
                        $samples[$r['batchId']] = ['batchId' => $r['batchId'], 'title' => $r['title'], 'eventType' => $r['eventType'], 'statusNote' => $r['statusNote'], 'createdAt' => Clock::isoFromDb($r['createdAt']), 'retryable' => (bool) $r['retryable'], 'count' => (int) $counts[$r['batchId']]];
                    }
                }
            }
            $out['samples'] = array_values($samples);
            return Response::json($out);
        }
        $where = $tab === 'recurring' ? "s.`repeat` <> 'ONCE'" : "s.`repeat` = 'ONCE'";
        $rows = Db::all(
            "SELECT s.*, c.fullName AS creatorName, (SELECT COUNT(*) FROM scheduled_notification_recipients r WHERE r.scheduleId = s.id) AS recipients
             FROM scheduled_notifications s LEFT JOIN employees c ON c.id = s.createdById WHERE $where
             ORDER BY s.status ASC, (s.nextRunAt IS NULL) ASC, s.nextRunAt ASC LIMIT 100",
        );
        $weekAgo = Clock::now()->modify('-7 days');
        $out['schedules'] = array_values(array_map(fn ($s) => [
            'id' => $s['id'], 'title' => $s['title'], 'body' => $s['body'], 'repeat' => $s['repeat'], 'weekdays' => $s['weekdays'], 'timeOfDay' => $s['timeOfDay'],
            'startDate' => $s['startDate'], 'extraTimes' => $s['extraTimes'], 'monthDays' => $s['monthDays'], 'intervalMinutes' => $s['intervalMinutes'] !== null ? (int) $s['intervalMinutes'] : null,
            'endDate' => $s['endDate'], 'channel' => $s['channel'], 'status' => $s['status'], 'nextRunAt' => Clock::isoFromDb($s['nextRunAt']), 'lastRunAt' => Clock::isoFromDb($s['lastRunAt']),
            'recipients' => (int) $s['recipients'], 'createdBy' => $s['creatorName'] !== null ? ['fullName' => $s['creatorName']] : null,
        ], array_filter($rows, fn ($s) => in_array($s['status'], ['ACTIVE', 'PAUSED'], true) || $tab === 'recurring' || Clock::fromDb($s['updatedAt']) > $weekAgo)));
        return Response::json($out);
    }

    private static function composer(Actor $me): array
    {
        $s = Settings::all();
        $live = Timely::notificationsLive();
        return Schedules::composerAudience($me) + [
            'confirmAbove' => Settings::int($s['notify.confirmAbove'], 20, 1, 1000),
            'live' => $live,
            'testMode' => $live && $s['timely.notifyTestMode'] !== 'false',
            'today' => Clock::ubDay(Clock::now()),
        ];
    }

    public static function newForm(Request $req): Response
    {
        return Response::json(self::composer(self::actor($req)));
    }

    public static function editForm(Request $req): Response
    {
        $sch = Db::one('SELECT * FROM scheduled_notifications WHERE id = ?', [$req->params['id']]);
        if (!$sch) {
            throw HttpError::notFound();
        }
        $c = self::composer(self::actor($req));
        $kept = array_column(Db::all('SELECT employeeId FROM scheduled_notification_recipients WHERE scheduleId = ?', [$sch['id']]), 'employeeId');
        $ids = array_flip(array_column($c['people'], 'id'));
        return Response::json($c + [
            'schedule' => [
                'id' => $sch['id'], 'title' => $sch['title'], 'body' => $sch['body'], 'status' => $sch['status'], 'repeat' => $sch['repeat'], 'startDate' => $sch['startDate'],
                'timeOfDay' => $sch['timeOfDay'], 'weekdays' => $sch['weekdays'], 'channel' => $sch['channel'], 'link' => $sch['link'], 'category' => $sch['category'],
                'extraTimes' => $sch['extraTimes'], 'monthDays' => $sch['monthDays'], 'intervalMinutes' => $sch['intervalMinutes'] !== null ? (int) $sch['intervalMinutes'] : null, 'endDate' => $sch['endDate'],
            ],
            'kept' => $kept,
            'missing' => count(array_filter($kept, fn ($x) => !isset($ids[$x]))),
        ]);
    }

    public static function rules(Request $req): Response
    {
        return Response::json([
            'rules' => Rules::all(), 'push' => PushConfig::publicView(),
            'events' => Rules::EVENTS, 'info' => Rules::INFO,
            'templates' => array_map(fn ($e) => ['title' => Templates::ALL[$e]['title'], 'body' => Templates::ALL[$e]['body']], array_combine(Rules::EVENTS, Rules::EVENTS)),
        ]);
    }

    public static function devices(Request $req): Response
    {
        $q = mb_substr(trim((string) $req->query('q', '')), 0, 60);
        $state = (string) $req->query('state', '');
        $w = [];
        $p = [];
        if ($state === 'inactive') {
            $w[] = 's.isActive = 0';
        } elseif ($state !== 'all') {
            $w[] = 's.isActive = 1';
        }
        if ($q !== '') {
            $w[] = 'e.fullName LIKE ?';
            $p[] = '%' . addcslashes($q, '%_\\') . '%';
        }
        $where = $w ? 'WHERE ' . implode(' AND ', $w) : '';
        $total = (int) Db::value("SELECT COUNT(*) FROM push_subscriptions s JOIN employees e ON e.id = s.employeeId $where", $p);
        $size = 30;
        $pages = max(1, (int) ceil($total / $size));
        $page = self::pageOf($req->query('page'), $pages);
        $rows = Db::all(
            "SELECT s.id, s.deviceLabel, s.isActive, s.createdAt, s.lastSeenAt, s.lastSuccessAt, s.failureCount, s.revokeReason, e.fullName, e.isActive AS employeeActive
             FROM push_subscriptions s JOIN employees e ON e.id = s.employeeId $where ORDER BY s.isActive DESC, s.lastSeenAt DESC LIMIT $size OFFSET " . (($page - 1) * $size),
            $p,
        );
        return Response::json([
            'total' => $total, 'page' => $page, 'pages' => $pages,
            'activeDevices' => (int) Db::value('SELECT COUNT(*) FROM push_subscriptions WHERE isActive = 1'),
            'people' => (int) Db::value('SELECT COUNT(DISTINCT employeeId) FROM push_subscriptions WHERE isActive = 1'),
            'push' => PushConfig::publicView(),
            'rows' => array_map(fn ($r) => [
                'id' => $r['id'], 'deviceLabel' => $r['deviceLabel'], 'isActive' => (bool) $r['isActive'], 'createdAt' => Clock::isoFromDb($r['createdAt']),
                'lastSeenAt' => Clock::isoFromDb($r['lastSeenAt']), 'lastSuccessAt' => Clock::isoFromDb($r['lastSuccessAt']), 'failureCount' => (int) $r['failureCount'],
                'revokeReason' => $r['revokeReason'], 'employee' => ['fullName' => $r['fullName'], 'isActive' => (bool) $r['employeeActive']],
            ], $rows),
        ]);
    }

    private const TYPE_FILTERS = [
        'manual' => "n.eventType = 'MANUAL'",
        'scheduled' => "n.eventType = 'SCHEDULED'",
        'attendance' => "n.eventType IN ('ATTENDANCE_CHECK_IN','ATTENDANCE_CHECK_OUT')",
        'task' => "n.eventType LIKE 'TASK\\_%'",
        'request' => "n.eventType LIKE 'REQUEST\\_%'",
        'test' => "n.eventType = 'TEST'",
    ];
    private const STATUSES = ['QUEUED', 'SENDING', 'SENT', 'SIMULATED', 'SKIPPED', 'CANCELLED', 'FAILED'];

    public static function history(Request $req): Response
    {
        $batch = $req->query('batch');
        if ($batch !== null && $batch !== '') {
            return self::batchDetail(mb_substr($batch, 0, 100));
        }
        $w = ['n.batchId IS NOT NULL'];
        $p = [];
        if (($from = (string) $req->query('from', '')) !== '' && ($f = Clock::parseInput("{$from}T00:00"))) {
            $w[] = 'n.createdAt >= ?';
            $p[] = Clock::db($f);
        }
        if (($to = (string) $req->query('to', '')) !== '' && ($t = Clock::parseInput("{$to}T23:59"))) {
            $w[] = 'n.createdAt <= ?';
            $p[] = Clock::db($t);
        }
        $q = mb_substr(trim((string) $req->query('q', '')), 0, 60);
        if ($q !== '') {
            $w[] = 'e.fullName LIKE ?';
            $p[] = '%' . addcslashes($q, '%_\\') . '%';
        }
        if (($dept = (string) $req->query('dept', '')) !== '') {
            $w[] = 'e.departmentId = ?';
            $p[] = $dept;
        }
        $type = (string) $req->query('type', '');
        if (isset(self::TYPE_FILTERS[$type])) {
            $w[] = self::TYPE_FILTERS[$type];
        }
        $status = (string) $req->query('status', '');
        if ($status === 'SENT') {
            $w[] = "n.status = 'SENT'";
        } elseif ($status === 'QUEUED') {
            $w[] = "n.status IN ('QUEUED','SENDING')";
        } elseif (in_array($status, self::STATUSES, true)) {
            $w[] = 'n.status = ?';
            $p[] = $status;
        }
        $channel = (string) $req->query('channel', '');
        if ($channel === 'TIMELY' || $channel === 'WEB_PUSH') {
            $w[] = 'n.channel = ?';
            $p[] = $channel;
        }
        $where = implode(' AND ', $w);
        $groups = array_column(Db::all("SELECT n.batchId, MAX(n.createdAt) AS last FROM notifications n JOIN employees e ON e.id = n.employeeId WHERE $where GROUP BY n.batchId ORDER BY last DESC LIMIT 2000", $p), 'batchId');
        $total = count($groups);
        $size = 25;
        $pages = max(1, (int) ceil($total / $size));
        $page = self::pageOf($req->query('page'), $pages);
        $ids = array_slice($groups, ($page - 1) * $size, $size);
        $rows = [];
        if ($ids) {
            $in = Db::in($ids);
            $samples = [];
            foreach (Db::all("SELECT batchId, title, eventType, source, automationKey, scheduleId, scheduledFor, createdById, createdAt FROM notifications WHERE batchId IN ($in) ORDER BY createdAt ASC", $ids) as $r) {
                $samples[$r['batchId']] ??= $r;
            }
            $counts = [];
            foreach (Db::all("SELECT batchId, status, COUNT(*) AS n FROM notifications WHERE batchId IN ($in) GROUP BY batchId, status", $ids) as $r) {
                $counts[$r['batchId']][$r['status']] = (int) $r['n'];
            }
            $times = [];
            foreach (Db::all("SELECT batchId, MAX(sentAt) AS sentAt, COUNT(*) AS n FROM notifications WHERE batchId IN ($in) GROUP BY batchId", $ids) as $r) {
                $times[$r['batchId']] = $r;
            }
            $people = [];
            foreach (Db::all("SELECT DISTINCT batchId, employeeId, channel FROM notifications WHERE batchId IN ($in)", $ids) as $r) {
                $people[$r['batchId']]['ids'][$r['employeeId']] = true;
                $people[$r['batchId']]['channels'][$r['channel']] = true;
            }
            $fails = [];
            foreach (Db::all("SELECT batchId, statusNote, status, retryable FROM notifications WHERE batchId IN ($in) AND status IN ('FAILED','SKIPPED') ORDER BY updatedAt DESC", $ids) as $r) {
                $fails[$r['batchId']] ??= $r;
            }
            $creatorIds = array_values(array_unique(array_filter(array_column($samples, 'createdById'))));
            $creators = $creatorIds ? array_column(Db::all('SELECT id, fullName FROM employees WHERE id IN (' . Db::in($creatorIds) . ')', $creatorIds), 'fullName', 'id') : [];
            $schedIds = array_values(array_unique(array_filter(array_column($samples, 'scheduleId'))));
            $scheds = $schedIds ? array_column(Db::all('SELECT id, `repeat` FROM scheduled_notifications WHERE id IN (' . Db::in($schedIds) . ')', $schedIds), 'repeat', 'id') : [];
            foreach ($ids as $id) {
                $s = $samples[$id] ?? null;
                if (!$s) {
                    continue;
                }
                $f = $fails[$id] ?? null;
                $c = $counts[$id] ?? [];
                $rows[] = [
                    'id' => $id, 'title' => $s['title'], 'eventType' => $s['eventType'], 'source' => $s['source'], 'automationKey' => $s['automationKey'],
                    'scheduleRepeat' => $s['scheduleId'] ? ($scheds[$s['scheduleId']] ?? null) : null, 'hasSchedule' => (bool) $s['scheduleId'],
                    'recipients' => isset($people[$id]) ? count($people[$id]['ids']) : (int) ($times[$id]['n'] ?? 0),
                    'channels' => isset($people[$id]) ? array_keys($people[$id]['channels']) : [],
                    'scheduledFor' => Clock::isoFromDb($s['scheduledFor']), 'submittedAt' => Clock::isoFromDb($times[$id]['sentAt'] ?? null),
                    'counts' => (object) $c, 'reason' => $f['statusNote'] ?? null,
                    'retryable' => !empty($c['FAILED']) && $f && $f['status'] === 'FAILED' && (bool) $f['retryable'],
                    'creator' => $s['createdById'] ? ($creators[$s['createdById']] ?? '—') : 'Систем',
                ];
            }
        }
        return Response::json([
            'total' => $total, 'page' => $page, 'pages' => $pages, 'rows' => $rows,
            'departments' => Db::all('SELECT id, name FROM departments ORDER BY name ASC'),
            'scheduledCount' => (int) Db::value("SELECT COUNT(*) FROM scheduled_notifications WHERE status = 'ACTIVE'"),
        ]);
    }

    private static function batchDetail(string $batchId): Response
    {
        $items = Db::all(
            'SELECT n.id, n.title, n.body, n.eventType, n.status, n.statusNote, n.retryable, n.sentAt, n.scheduledFor, n.createdAt, n.recipientCount, n.duplicate,
                    n.channel, n.deviceCount, n.acceptedCount, n.inboxId, e.fullName, e.isActive AS employeeActive, d.name AS departmentName,
                    i.readAt, i.clickedAt
             FROM notifications n JOIN employees e ON e.id = n.employeeId LEFT JOIN departments d ON d.id = e.departmentId
             LEFT JOIN inbox_notifications i ON i.id = n.inboxId
             WHERE n.batchId = ? ORDER BY n.createdAt ASC LIMIT 1000',
            [$batchId],
        );
        return Response::json([
            'batchId' => $batchId,
            'items' => array_map(fn ($i) => [
                'id' => $i['id'], 'title' => $i['title'], 'body' => $i['body'], 'eventType' => $i['eventType'], 'status' => $i['status'], 'statusNote' => $i['statusNote'],
                'retryable' => (bool) $i['retryable'], 'sentAt' => Clock::isoFromDb($i['sentAt']), 'scheduledFor' => Clock::isoFromDb($i['scheduledFor']),
                'createdAt' => Clock::isoFromDb($i['createdAt']), 'duplicate' => (bool) $i['duplicate'], 'channel' => $i['channel'],
                'deviceCount' => $i['deviceCount'] !== null ? (int) $i['deviceCount'] : null, 'acceptedCount' => $i['acceptedCount'] !== null ? (int) $i['acceptedCount'] : null,
                'inboxId' => $i['inboxId'], 'read' => $i['readAt'] !== null, 'clicked' => $i['clickedAt'] !== null,
                'employee' => ['fullName' => $i['fullName'], 'isActive' => (bool) $i['employeeActive'], 'department' => $i['departmentName'] !== null ? ['name' => $i['departmentName']] : null],
            ], $items),
        ]);
    }

    // ------------------------------------------------------------------ actions

    public static function send(Request $req): Response
    {
        $a = self::actor($req);
        $input = self::messageInput($req);
        if ($req->boolField('scheduled')) {
            Schedules::create($a, $input);
            return Response::json(['redirect' => '/management/notifications?ok=notification_scheduled'], 200, 'Хадгаллаа.');
        }
        Schedules::sendNow($a, $input);
        return Response::json(['redirect' => '/management/notifications/history?ok=notification_sent'], 200, 'Хадгаллаа.');
    }

    public static function updateSchedule(Request $req): Response
    {
        Schedules::update(self::actor($req), $req->params['id'], self::messageInput($req));
        return Response::json(['redirect' => '/management/notifications?ok=schedule_updated'], 200, 'Хадгаллаа.');
    }

    public static function scheduleStatus(Request $req): Response
    {
        $action = $req->str('action');
        if (!in_array($action, ['PAUSE', 'RESUME', 'CANCEL', 'DELETE'], true)) {
            throw new HttpError('Үйлдэл буруу байна.');
        }
        Schedules::setStatus(self::actor($req), $req->params['id'], $action);
        return Response::ok(match ($action) {
            'PAUSE' => 'Түр зогсоолоо.',
            'RESUME' => 'Үргэлжлүүллээ.',
            'DELETE' => 'Устгалаа. Илгээсэн түүх хадгалагдана.',
            default => 'Цуцаллаа.',
        });
    }

    public static function runSchedule(Request $req): Response
    {
        $n = Schedules::runNow(self::actor($req), $req->params['id']);
        return Response::ok("$n хүлээн авагчид одоо илгээхээр дараалалд орлоо. Товлол өөрчлөгдөөгүй.");
    }

    public static function saveRule(Request $req): Response
    {
        $a = self::actor($req);
        $event = $req->params['event'];
        if (!Rules::isEvent($event)) {
            throw new HttpError('Үйл явдал олдсонгүй.');
        }
        $channel = $req->str('channel');
        $title = trim($req->str('title', 1000));
        $body = trim($req->str('body', 5000));
        if (mb_strlen($title) > 120 || mb_strlen($body) > 500) {
            throw new HttpError('Гарчиг 120, текст 500 тэмдэгтээс ихгүй байна.');
        }
        if (preg_match('#https?://#i', $title . $body)) {
            throw new HttpError('Загварт гадны холбоос оруулахгүй.');
        }
        $enabled = $req->boolField('enabled');
        Rules::save($event, ['enabled' => $enabled, 'channel' => Links::isChannel($channel) ? $channel : 'TIMELY', 'title' => $title !== '' ? $title : null, 'body' => $body !== '' ? $body : null], $a->id);
        Audit::log($a->id, 'NOTIFICATION_RULE_SAVED', 'SETTING', $event, ['enabled' => $enabled, 'channel' => $channel]);
        return Response::ok('Дүрмийг хадгаллаа.');
    }

    /** Composer "test on my own device": the draft goes ONLY to the admin's own devices. */
    public static function testPush(Request $req): Response
    {
        $a = self::actor($req);
        $cfg = PushConfig::get();
        if (!$cfg['enabled']) {
            throw new HttpError($cfg['configured'] ? 'Web Push унтраалттай байна (WEB_PUSH_ENABLED=false).' : 'Сервер дээр Web Push тохируулаагүй байна.');
        }
        $devices = (int) Db::value('SELECT COUNT(*) FROM push_subscriptions WHERE employeeId = ? AND isActive = 1', [$a->id]);
        if (!$devices) {
            throw new HttpError('Танд бүртгэлтэй төхөөрөмж алга. «Бүртгэл → Мэдэгдэл идэвхжүүлэх»-ээр бүртгүүлнэ үү.');
        }
        $title = mb_substr(trim($req->str('title', 1000)), 0, 120) ?: 'Туршилт';
        $body = mb_substr(trim($req->str('body', 5000)), 0, 500) ?: 'Туршилтын мэдэгдэл';
        Db::transaction(fn () => Outbox::enqueue([[
            'event' => 'TEST', 'channel' => 'WEB_PUSH', 'employeeId' => $a->id, 'source' => 'TEST', 'createdById' => $a->id,
            'dedupeKey' => "COMPOSERTEST:{$a->id}:" . Uuid::v4(), 'link' => Links::safeAppPath($req->str('link', 400)) ?? '/notifications', 'title' => $title, 'body' => $body,
        ]]));
        Outbox::kick();
        return Response::ok("Зөвхөн таны $devices төхөөрөмж рүү туршилт илгээгдэж байна.");
    }

    public static function revokeDevice(Request $req): Response
    {
        $id = $req->params['id'];
        if (!WebPush::revoke(['ids' => [$id]], 'ADMIN_REVOKED')) {
            throw new HttpError('Идэвхтэй төхөөрөмж олдсонгүй.');
        }
        Audit::log(self::actor($req)->id, 'PUSH_DEVICE_REVOKED', 'PUSH_SUBSCRIPTION', $id, ['byAdmin' => true]);
        return Response::ok('Төхөөрөмжийг идэвхгүй болголоо.');
    }
}
