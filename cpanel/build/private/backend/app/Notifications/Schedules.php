<?php

declare(strict_types=1);

namespace App\Notifications;

use App\Auth\Actor;
use App\Http\HttpError;
use App\Integrations\Timely\Config as TimelyConfig;
use App\Push\PushConfig;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Env;
use App\Support\Links;
use App\Support\Settings;
use App\Support\Uuid;
use App\Work\Directory;

/**
 * Manual and scheduled notifications (port of src/server/notifications/schedules.ts
 * and src/lib/schedule-time.ts). Recipients are always explicit and re-validated
 * when saved AND when each occurrence is sent; an occurrence is sent at most
 * once and never later than GRACE after its time.
 */
final class Schedules
{
    public const REPEATS = ['ONCE', 'DAILY', 'WORKDAYS', 'WEEKLY', 'MONTHLY', 'INTERVAL'];
    public const GRACE_MS = 2 * 60 * 60_000;
    public const MIN_INTERVAL_MINUTES = 60;
    public const MAX_RECIPIENTS = 1000;
    private const TIME_RE = '/^([01]\d|2[0-3]):([0-5]\d)$/';
    private const DATE_RE = '/^\d{4}-\d{2}-\d{2}$/';

    // ------------------------------------------------------------ pure schedule arithmetic

    private static function lastDayOfMonth(string $day): int
    {
        [$y, $m] = array_map('intval', explode('-', $day));
        return cal_days_in_month_safe($y, $m);
    }

    /** First occurrence strictly after $after (Asia/Ulaanbaatar), or null. */
    public static function nextOccurrence(array $s, \DateTimeImmutable $after): ?\DateTimeImmutable
    {
        $endLimit = !empty($s['endDate']) ? Clock::ms(Clock::at($s['endDate'], '23:59')) + 59_999 : PHP_INT_MAX;
        $within = fn (?\DateTimeImmutable $t) => $t && Clock::ms($t) <= $endLimit ? $t : null;
        $afterMs = Clock::ms($after);
        if ($s['repeat'] === 'ONCE') {
            $t = Clock::at($s['startDate'], $s['timeOfDay']);
            return $t > $after ? $t : null;
        }
        if ($s['repeat'] === 'INTERVAL') {
            $step = max(self::MIN_INTERVAL_MINUTES, (int) ($s['intervalMinutes'] ?? 0)) * 60_000;
            $anchor = Clock::ms(Clock::at($s['startDate'], $s['timeOfDay']));
            if ($afterMs < $anchor) {
                return $within(self::fromMs($anchor));
            }
            $k = intdiv($afterMs - $anchor, $step) + 1;
            return $within(self::fromMs($anchor + $k * $step));
        }
        $times = array_filter(array_merge([$s['timeOfDay']], !empty($s['extraTimes']) ? explode(',', $s['extraTimes']) : []), fn ($t) => preg_match(self::TIME_RE, $t));
        sort($times);
        $start = Clock::at($s['startDate'], '00:00');
        $from = $after > $start ? $after : $start;
        $monthly = $s['repeat'] === 'MONTHLY';
        $days = array_map('intval', array_filter(explode(',', (string) ($s['weekdays'] ?? '')), fn ($x) => $x !== ''));
        $mdays = array_filter(explode(',', (string) ($s['monthDays'] ?? '')), fn ($x) => $x !== '');
        $fromMs = Clock::ms($from);
        for ($i = 0; $i <= ($monthly ? 70 : 14); $i++) {
            $day = Clock::ubDay(self::fromMs($fromMs + $i * 86_400_000));
            if ($monthly) {
                $dom = (int) substr($day, 8, 2);
                if (!in_array((string) $dom, $mdays, true) && !(in_array('L', $mdays, true) && $dom === self::lastDayOfMonth($day))) {
                    continue;
                }
            } elseif (!in_array(Clock::ubWeekday(Clock::at($day, '12:00')), $days, true)) {
                continue;
            }
            foreach ($times as $time) {
                $t = Clock::at($day, $time);
                if ($t > $after && $t >= $start) {
                    return $within($t);
                }
            }
        }
        return null;
    }

    /** @return list<\DateTimeImmutable> */
    public static function previewOccurrences(array $s, \DateTimeImmutable $from, int $count = 5): array
    {
        $out = [];
        $cur = $from;
        for ($i = 0; $i < $count; $i++) {
            $n = self::nextOccurrence($s, $cur);
            if (!$n) {
                break;
            }
            $out[] = $n;
            $cur = $n;
        }
        return $out;
    }

    private static function fromMs(int $ms): \DateTimeImmutable
    {
        return (new \DateTimeImmutable('@' . intdiv($ms, 1000)))->setTimezone(Clock::utc())->modify('+' . ($ms % 1000) . ' milliseconds');
    }

    // ------------------------------------------------------------ input validation

    private static function cleanMeta(array $in): array
    {
        $channel = isset($in['channel']) && Links::isChannel((string) $in['channel']) ? $in['channel'] : 'TIMELY';
        $rawLink = (string) ($in['link'] ?? '');
        $link = $rawLink !== '' ? Links::safeAppPath($rawLink) : null;
        if ($rawLink !== '' && !$link) {
            throw new HttpError('Очих хуудас буруу байна.');
        }
        $category = substr(preg_replace('/[^A-Z_]/', '', (string) ($in['category'] ?? '')), 0, 40) ?: 'GENERAL_ANNOUNCEMENT';
        return ['channel' => $channel, 'link' => $link, 'category' => $category];
    }

    private static function cleanText(string $title, string $body): array
    {
        $t = preg_replace('/\s+/u', ' ', trim($title));
        $b = trim($body);
        if ($t === '') {
            throw new HttpError('Гарчгийг бичнэ үү.');
        }
        if ($b === '') {
            throw new HttpError('Мэдэгдлийн текстийг бичнэ үү.');
        }
        if (self::jsLen($t) > Outbox::TITLE_LIMIT) {
            throw new HttpError('Гарчиг ' . Outbox::TITLE_LIMIT . ' тэмдэгтээс ихгүй байна.');
        }
        if (self::jsLen($b) > Outbox::BODY_LIMIT) {
            throw new HttpError('Текст ' . Outbox::BODY_LIMIT . ' тэмдэгтээс ихгүй байна.');
        }
        return [$t, $b];
    }

    /** JavaScript string length (UTF-16 code units), as in the original validation. */
    private static function jsLen(string $s): int
    {
        return intdiv(strlen(mb_convert_encoding($s, 'UTF-16LE', 'UTF-8')), 2);
    }

    /** Selected people + whole departments / roles / everyone, resolved on the server. */
    public static function resolveRecipients(Actor $actor, array $in): array
    {
        $purpose = in_array($in['channel'] ?? '', ['WEB_PUSH', 'BOTH'], true) ? 'push' : 'notify';
        $ids = [];
        foreach ($in['recipientIds'] ?? [] as $id) {
            $ids[(string) $id] = true;
        }
        $groups = [];
        $gp = [];
        if (!empty($in['allEmployees'])) {
            $groups[] = '1=1';
        }
        $depts = array_slice($in['departmentIds'] ?? [], 0, 100);
        if ($depts) {
            $groups[] = 'e.departmentId IN (' . Db::in($depts) . ')';
            array_push($gp, ...$depts);
        }
        $roles = array_slice($in['roleCodes'] ?? [], 0, 5);
        if ($roles) {
            $groups[] = 'EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = e.id AND r.code IN (' . Db::in($roles) . '))';
            array_push($gp, ...$roles);
        }
        if ($groups && ($w = Directory::eligibleWhere($actor, $purpose))) {
            $rows = Db::all("SELECT e.id FROM employees e WHERE ({$w[0]}) AND (" . implode(' OR ', $groups) . ') LIMIT ' . (self::MAX_RECIPIENTS + 1), array_merge($w[1], $gp));
            foreach ($rows as $r) {
                $ids[$r['id']] = true;
            }
        }
        return array_keys($ids);
    }

    private static function cleanRecipients(Actor $actor, array $ids, ?string $confirmCount, string $channel = 'TIMELY'): array
    {
        if (!$actor->isAdmin()) {
            throw new HttpError('Энэ үйлдлийг хийх эрх танд алга.');
        }
        if (!$ids) {
            throw new HttpError('Хүлээн авагчийг сонгоно уу.');
        }
        if (count($ids) > self::MAX_RECIPIENTS) {
            throw new HttpError('Нэг удаад ' . self::MAX_RECIPIENTS . '-аас олон хүн сонгох боломжгүй.');
        }
        $ok = Directory::filterEligible($actor, $channel === 'TIMELY' ? 'notify' : 'push', $ids);
        if (count($ok) !== count(array_unique($ids))) {
            throw new HttpError($channel === 'TIMELY'
                ? 'Сонгосон хүмүүсийн зарим нь мэдэгдэл хүлээн авах боломжгүй (идэвхгүй, Timely-тэй холбогдоогүй эсвэл мэдэгдэл хаасан). Жагсаалтаа шинэчилнэ үү.'
                : 'Сонгосон хүмүүсийн зарим нь идэвхгүй эсвэл мэдэгдэл хаасан байна. Жагсаалтаа шинэчилнэ үү.');
        }
        $limit = Settings::int(Settings::get('notify.confirmAbove'), 20, 1, 1000);
        $n = count($ok);
        if ($n > $limit && $confirmCount !== (string) $n) {
            throw new HttpError("$n хүнд илгээх гэж байна. Баталгаажуулахын тулд хүлээн авагчийн тоог ($n) бичнэ үү.");
        }
        return $ok;
    }

    /** Send immediately. @return array{batchId:string,count:int} */
    public static function sendNow(Actor $actor, array $in): array
    {
        [$title, $body] = self::cleanText((string) ($in['title'] ?? ''), (string) ($in['body'] ?? ''));
        $meta = self::cleanMeta($in);
        $ids = self::cleanRecipients($actor, self::resolveRecipients($actor, $in), $in['confirmCount'] ?? null, $meta['channel']);
        $batchId = 'MANUAL:' . Uuid::v4();
        $count = Db::transaction(fn () => Outbox::enqueue(array_map(fn ($e) => [
            'event' => 'MANUAL', 'employeeId' => $e, 'dedupeKey' => "$batchId:$e", 'source' => 'MANUAL', 'title' => $title, 'body' => $body,
            'batchId' => $batchId, 'createdById' => $actor->id, 'channel' => $meta['channel'], 'link' => $meta['link'], 'category' => $meta['category'],
        ], $ids)));
        Audit::log($actor->id, 'NOTIFICATION_SENT_MANUAL', 'NOTIFICATION_BATCH', $batchId, ['recipients' => $count, 'channel' => $meta['channel']]);
        Outbox::kick();
        return ['batchId' => $batchId, 'count' => $count];
    }

    private static function cleanSchedule(array $in): array
    {
        $repeat = in_array($in['repeat'] ?? '', self::REPEATS, true) ? $in['repeat'] : null;
        if (!$repeat) {
            throw new HttpError('Давтамжийг сонгоно уу.');
        }
        $time = (string) ($in['time'] ?? '');
        $date = (string) ($in['date'] ?? '');
        if (!preg_match(self::TIME_RE, $time)) {
            throw new HttpError('Цагийг ЦЦ:ММ хэлбэрээр оруулна уу.');
        }
        if (!preg_match(self::DATE_RE, $date)) {
            throw new HttpError('Огноог сонгоно уу.');
        }
        $weekdays = $extraTimes = $monthDays = null;
        $intervalMinutes = null;
        $endDate = !empty($in['endDate']) && $repeat !== 'ONCE' ? (string) $in['endDate'] : null;
        if ($endDate !== null && (!preg_match(self::DATE_RE, $endDate) || $endDate < $date)) {
            throw new HttpError('Дуусах огноо эхлэх огнооноос хойш байна.');
        }
        if ($repeat === 'WORKDAYS') {
            $weekdays = '1,2,3,4,5';
        }
        if ($repeat === 'DAILY') {
            $weekdays = '0,1,2,3,4,5,6';
        }
        if ($repeat === 'WEEKLY') {
            $days = array_values(array_unique(array_filter(array_map(fn ($d) => preg_match('/^\s*-?\d/', (string) $d) ? (int) $d : -1, $in['weekdays'] ?? []), fn ($n) => $n >= 0 && $n <= 6)));
            sort($days);
            if (!$days) {
                throw new HttpError('Долоо хоногийн өдрийг сонгоно уу.');
            }
            $weekdays = implode(',', $days);
        }
        $extra = trim((string) ($in['extraTimes'] ?? ''));
        if (in_array($repeat, ['DAILY', 'WORKDAYS', 'WEEKLY', 'MONTHLY'], true) && $extra !== '') {
            $times = array_values(array_unique(preg_split('/[,\s]+/', $extra, -1, PREG_SPLIT_NO_EMPTY)));
            if (count($times) > 6 || array_filter($times, fn ($t) => !preg_match(self::TIME_RE, $t))) {
                throw new HttpError('Нэмэлт цагийг ЦЦ:ММ хэлбэрээр, таслалаар (ихдээ 6) оруулна уу.');
            }
            $rest = array_values(array_filter($times, fn ($t) => $t !== $time));
            sort($rest);
            $extraTimes = $rest ? implode(',', $rest) : null;
        }
        if ($repeat === 'MONTHLY') {
            $parts = array_values(array_unique(preg_split('/[,\s]+/', strtoupper((string) ($in['monthDays'] ?? '')), -1, PREG_SPLIT_NO_EMPTY)));
            $ok = array_values(array_filter($parts, fn ($p) => $p === 'L' || (preg_match('/^\d{1,2}$/', $p) && (int) $p >= 1 && (int) $p <= 31)));
            if (!$ok || count($ok) !== count($parts)) {
                throw new HttpError('Сарын өдрүүдийг 1–31 эсвэл L (сарын сүүлийн өдөр) гэж таслалаар оруулна уу.');
            }
            usort($ok, fn ($a, $b) => ($a === 'L' ? 99 : (int) $a) <=> ($b === 'L' ? 99 : (int) $b));
            $monthDays = implode(',', array_map(fn ($p) => $p === 'L' ? 'L' : (string) $p, $ok));
        }
        if ($repeat === 'INTERVAL') {
            $raw = (string) ($in['intervalMinutes'] ?? '');
            $n = preg_match('/^\s*-?\d+/', $raw) ? (int) $raw : null;
            if ($n === null || $n < self::MIN_INTERVAL_MINUTES || $n > 7 * 24 * 60) {
                throw new HttpError('Давтамжийн завсар ' . self::MIN_INTERVAL_MINUTES . ' минутаас 7 хоногийн хооронд байна.');
            }
            $intervalMinutes = $n;
        }
        return ['repeat' => $repeat, 'timeOfDay' => $time, 'startDate' => $date, 'weekdays' => $weekdays, 'extraTimes' => $extraTimes, 'monthDays' => $monthDays, 'intervalMinutes' => $intervalMinutes, 'endDate' => $endDate];
    }

    public static function create(Actor $actor, array $in, ?\DateTimeImmutable $now = null): string
    {
        $now ??= Clock::now();
        [$title, $body] = self::cleanText((string) ($in['title'] ?? ''), (string) ($in['body'] ?? ''));
        $meta = self::cleanMeta($in);
        $ids = self::cleanRecipients($actor, self::resolveRecipients($actor, $in), $in['confirmCount'] ?? null, $meta['channel']);
        $cfg = self::cleanSchedule($in);
        $next = self::nextOccurrence($cfg, $now);
        if (!$next) {
            throw new HttpError('Сонгосон огноо, цаг өнгөрсөн байна.');
        }
        $id = Db::transaction(function () use ($title, $body, $cfg, $meta, $next, $actor, $ids) {
            $ts = Clock::db();
            $id = Db::insert('scheduled_notifications', ['title' => $title, 'body' => $body] + $cfg + $meta + ['status' => 'ACTIVE', 'nextRunAt' => Clock::db($next), 'runCount' => 0, 'createdById' => $actor->id, 'createdAt' => $ts, 'updatedAt' => $ts]);
            foreach ($ids as $e) {
                Db::insert('scheduled_notification_recipients', ['scheduleId' => $id, 'employeeId' => $e], false);
            }
            return $id;
        });
        Audit::log($actor->id, 'NOTIFICATION_SCHEDULED', 'SCHEDULE', $id, ['repeat' => $cfg['repeat'], 'recipients' => count($ids), 'channel' => $meta['channel']]);
        return $id;
    }

    public static function update(Actor $actor, string $id, array $in, ?\DateTimeImmutable $now = null): void
    {
        $now ??= Clock::now();
        $existing = Db::one('SELECT status FROM scheduled_notifications WHERE id = ?', [$id]);
        if (!$existing || !in_array($existing['status'], ['ACTIVE', 'PAUSED'], true)) {
            throw new HttpError('Товлосон мэдэгдэл олдсонгүй.');
        }
        [$title, $body] = self::cleanText((string) ($in['title'] ?? ''), (string) ($in['body'] ?? ''));
        $meta = self::cleanMeta($in);
        $ids = self::cleanRecipients($actor, self::resolveRecipients($actor, $in), $in['confirmCount'] ?? null, $meta['channel']);
        $cfg = self::cleanSchedule($in);
        $next = self::nextOccurrence($cfg, $now);
        if (!$next) {
            throw new HttpError('Сонгосон огноо, цаг өнгөрсөн байна.');
        }
        Db::transaction(function () use ($id, $title, $body, $cfg, $meta, $next, $ids) {
            Db::run('DELETE FROM scheduled_notification_recipients WHERE scheduleId = ?', [$id]);
            Db::update('scheduled_notifications', ['title' => $title, 'body' => $body] + $cfg + $meta + ['nextRunAt' => Clock::db($next)], ['id' => $id], true);
            foreach ($ids as $e) {
                Db::insert('scheduled_notification_recipients', ['scheduleId' => $id, 'employeeId' => $e], false);
            }
        });
        Audit::log($actor->id, 'SCHEDULE_UPDATED', 'SCHEDULE', $id, ['repeat' => $cfg['repeat'], 'recipients' => count($ids)]);
    }

    public static function setStatus(Actor $actor, string $id, string $action, ?\DateTimeImmutable $now = null): void
    {
        $now ??= Clock::now();
        if (!$actor->isAdmin()) {
            throw new HttpError('Энэ үйлдлийг хийх эрх танд алга.');
        }
        $s = Db::one('SELECT * FROM scheduled_notifications WHERE id = ?', [$id]);
        if (!$s) {
            throw new HttpError('Товлосон мэдэгдэл олдсонгүй.');
        }
        if ($action === 'PAUSE') {
            if ($s['status'] !== 'ACTIVE') {
                throw new HttpError('Зөвхөн идэвхтэй мэдэгдлийг түр зогсооно.');
            }
            Db::update('scheduled_notifications', ['status' => 'PAUSED'], ['id' => $id], true);
        } elseif ($action === 'RESUME') {
            if ($s['status'] !== 'PAUSED') {
                throw new HttpError('Зөвхөн түр зогссон мэдэгдлийг үргэлжлүүлнэ.');
            }
            // Missed occurrences while paused are not sent: continue from now.
            $next = self::nextOccurrence($s, $now);
            Db::update('scheduled_notifications', ['status' => $next ? 'ACTIVE' : 'COMPLETED', 'nextRunAt' => $next ? Clock::db($next) : null], ['id' => $id], true);
        } elseif ($action === 'DELETE') {
            // History is kept: notifications.scheduleId is set to NULL (as Prisma onDelete: SetNull).
            Db::transaction(function () use ($id) {
                Db::run('UPDATE notifications SET scheduleId = NULL WHERE scheduleId = ?', [$id]);
                Db::run('DELETE FROM scheduled_notification_recipients WHERE scheduleId = ?', [$id]);
                Db::run('DELETE FROM scheduled_notifications WHERE id = ?', [$id]);
            });
        } elseif ($action === 'CANCEL') {
            if (!in_array($s['status'], ['ACTIVE', 'PAUSED'], true)) {
                throw new HttpError('Энэ мэдэгдлийг цуцлах боломжгүй.');
            }
            Db::update('scheduled_notifications', ['status' => 'CANCELLED', 'nextRunAt' => null], ['id' => $id], true);
        } else {
            throw new HttpError('Үйлдэл буруу байна.');
        }
        Audit::log($actor->id, "SCHEDULE_$action", 'SCHEDULE', $id);
    }

    private static function activeRecipients(array $s, bool $hideTest): array
    {
        $rec = array_column(Db::all('SELECT employeeId FROM scheduled_notification_recipients WHERE scheduleId = ?', [$s['id']]), 'employeeId');
        if (!$rec) {
            return [];
        }
        $sql = "SELECT id FROM employees WHERE id IN (" . Db::in($rec) . ") AND isActive = 1 AND employmentStatus = 'ACTIVE' AND notificationsEnabled = 1";
        if ($s['channel'] === 'TIMELY') {
            $sql .= ' AND timelyEmployeeId IS NOT NULL';
        }
        if ($hideTest) {
            $sql .= ' AND isTestParticipant = 0';
        }
        return array_column(Db::all($sql, $rec), 'id');
    }

    private static function items(array $s, array $ids, string $batchId, string $source, ?string $createdBy, ?\DateTimeImmutable $occurrence): array
    {
        return array_map(fn ($e) => array_filter([
            'event' => 'SCHEDULED', 'employeeId' => $e, 'dedupeKey' => "$batchId:$e", 'source' => $source, 'title' => $s['title'], 'body' => $s['body'],
            'batchId' => $batchId, 'scheduleId' => $s['id'], 'scheduledFor' => $occurrence, 'createdById' => $createdBy,
            'channel' => Links::isChannel($s['channel']) ? $s['channel'] : 'TIMELY', 'link' => $s['link'], 'category' => $s['category'] ?? 'SCHEDULED',
        ], fn ($v) => $v !== null), $ids);
    }

    /** Cron step: send every occurrence whose time has passed (once), then move to the next one. */
    public static function processDue(?\DateTimeImmutable $now = null, bool $dryRun = false): array
    {
        $now ??= Clock::now();
        $out = ['due' => 0, 'sent' => 0, 'skippedLate' => 0, 'recipients' => 0];
        $due = Db::all("SELECT * FROM scheduled_notifications WHERE status = 'ACTIVE' AND nextRunAt <= ? ORDER BY nextRunAt ASC LIMIT 200", [Clock::db($now)]);
        $out['due'] = count($due);
        $hideTest = !Env::showTestAccounts() && !TimelyConfig::isMock();
        foreach ($due as $s) {
            $occurrence = Clock::fromDb($s['nextRunAt']);
            $late = Clock::ms($now) - Clock::ms($occurrence) > self::GRACE_MS;
            $ids = $late ? [] : self::activeRecipients($s, $hideTest);
            if ($dryRun) {
                if ($late) {
                    $out['skippedLate']++;
                } else {
                    $out['sent']++;
                    $out['recipients'] += count($ids);
                }
                continue;
            }
            // Missed-run policy: continue from the first occurrence within GRACE.
            $next = self::nextOccurrence($s, $occurrence);
            if ($next && Clock::ms($now) - Clock::ms($next) > self::GRACE_MS) {
                $next = self::nextOccurrence($s, self::fromMs(Clock::ms($now) - self::GRACE_MS));
            }
            $batchId = "SCHED:{$s['id']}:" . Clock::ms($occurrence);
            Db::transaction(function () use ($s, $next, $late, $now, $ids, $batchId, $occurrence) {
                // Claim this occurrence (a concurrent run sees nextRunAt changed and does nothing).
                $sql = 'UPDATE scheduled_notifications SET nextRunAt = ?, status = ?, updatedAt = ?' . ($late ? '' : ', lastRunAt = ?, runCount = runCount + 1')
                    . " WHERE id = ? AND status = 'ACTIVE' AND nextRunAt = ?";
                $p = [$next ? Clock::db($next) : null, $next ? 'ACTIVE' : 'COMPLETED', Clock::db()];
                if (!$late) {
                    $p[] = Clock::db($now);
                }
                array_push($p, $s['id'], $s['nextRunAt']);
                if (Db::run($sql, $p)->rowCount() !== 1 || $late) {
                    return;
                }
                Outbox::enqueue(self::items($s, $ids, $batchId, 'SCHEDULED', $s['createdById'], $occurrence));
            });
            if ($late) {
                $out['skippedLate']++;
            } else {
                $out['sent']++;
                $out['recipients'] += count($ids);
            }
        }
        return $out;
    }

    /** "Run once now": sends the current text without changing the schedule. */
    public static function runNow(Actor $actor, string $id, ?\DateTimeImmutable $now = null): int
    {
        $now ??= Clock::now();
        if (!$actor->isAdmin()) {
            throw new HttpError('Энэ үйлдлийг хийх эрх танд алга.');
        }
        $s = Db::one('SELECT * FROM scheduled_notifications WHERE id = ?', [$id]);
        if (!$s) {
            throw new HttpError('Товлосон мэдэгдэл олдсонгүй.');
        }
        $ids = self::activeRecipients($s, false);
        $batchId = "SCHEDNOW:{$s['id']}:" . Clock::ms($now);
        $count = Db::transaction(fn () => Outbox::enqueue(self::items($s, $ids, $batchId, 'MANUAL', $actor->id, null)));
        Audit::log($actor->id, 'SCHEDULE_RUN_NOW', 'SCHEDULE', $id, ['recipients' => $count]);
        Outbox::kick();
        return $count;
    }

    /** People + reach information for the composer. */
    public static function composerAudience(Actor $actor): array
    {
        $people = Directory::pickerPeople($actor, 'push');
        $timely = Directory::pickerPeople($actor, 'notify');
        $ids = array_column($people, 'id');
        $pushIds = $roleMembers = [];
        if ($ids) {
            $pushIds = array_column(Db::all('SELECT DISTINCT employeeId FROM push_subscriptions WHERE isActive = 1 AND employeeId IN (' . Db::in($ids) . ')', $ids), 'employeeId');
            foreach (Db::all('SELECT er.employeeId, r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId IN (' . Db::in($ids) . ')', $ids) as $r) {
                $roleMembers[$r['code']][] = $r['employeeId'];
            }
        }
        return [
            'people' => $people,
            'audience' => ['timelyIds' => array_column($timely, 'id'), 'pushIds' => $pushIds, 'roleMembers' => (object) $roleMembers, 'pushEnabled' => PushConfig::get()['enabled']],
        ];
    }
}

function cal_days_in_month_safe(int $y, int $m): int
{
    return (int) (new \DateTimeImmutable(sprintf('%04d-%02d-01', $y, $m), new \DateTimeZone('UTC')))->format('t');
}
