<?php

declare(strict_types=1);

namespace App\Work;

use App\Auth\Access;
use App\Auth\Actor;
use App\Http\HttpError;
use App\Notifications\Outbox;
use App\Support\Audit;
use App\Support\Clock;
use App\Support\Db;
use DateTimeImmutable;

/**
 * Task management (port of src/server/tasks.ts). All rules are enforced here:
 *   * only MANAGERs create tasks, and only for employees in their scope;
 *   * an employee changes only their own assignment, along EMPLOYEE_TRANSITIONS;
 *   * a task is managed by its creator (or a manager whose scope covers every
 *     assignee); everyone else gets "not found" (no IDOR information leak).
 * Notifications are queued in the same transaction as the change.
 */
final class Tasks
{
    public const STATUSES = ['NEW', 'ACCEPTED', 'IN_PROGRESS', 'DONE', 'CANCELLED'];
    public const OPEN = ['NEW', 'ACCEPTED', 'IN_PROGRESS'];
    public const TRANSITIONS = [
        'NEW' => ['ACCEPTED', 'IN_PROGRESS'],
        'ACCEPTED' => ['IN_PROGRESS', 'DONE'],
        'IN_PROGRESS' => ['DONE'],
        'DONE' => [],
        'CANCELLED' => [],
    ];
    public const STATUS_LABELS = ['NEW' => 'Шинэ', 'ACCEPTED' => 'Хүлээн авсан', 'IN_PROGRESS' => 'Хийж байна', 'DONE' => 'Дуусгасан', 'CANCELLED' => 'Цуцалсан'];
    public const TITLE_MAX = 120;
    public const DESCRIPTION_MAX = 1000;
    public const NOTE_MAX = 500;
    private const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    public static function makeCode(string $prefix): string
    {
        $s = '';
        foreach (str_split(random_bytes(6)) as $b) {
            $s .= self::ALPHABET[ord($b) % 32];
        }
        return "$prefix-$s";
    }

    /** @template T @param callable(string):T $create @return T */
    public static function withUniqueCode(string $prefix, callable $create): mixed
    {
        for ($i = 0; $i < 5; $i++) {
            try {
                return $create(self::makeCode($prefix));
            } catch (\Throwable $e) {
                if (!Db::isUniqueViolation($e)) {
                    throw $e;
                }
            }
        }
        throw new HttpError('Дахин оролдоно уу.');
    }

    public static function isOpen(string $status): bool
    {
        return in_array($status, self::OPEN, true);
    }

    public static function isOverdue(array $row, ?DateTimeImmutable $now = null): bool
    {
        $due = Clock::fromDb($row['dueAt'] ?? null);
        return $due !== null && $due < ($now ?? Clock::now()) && self::isOpen($row['status']);
    }

    private static function clean(string $v): ?string
    {
        $v = mb_substr(trim($v), 0, self::NOTE_MAX);
        return $v === '' ? null : $v;
    }

    /** @param array{title:string,description:?string,deadline:?DateTimeImmutable,assigneeIds:list<string>} $input */
    private static function cleanInput(array $input, DateTimeImmutable $now, ?DateTimeImmutable $existingDeadline = null): array
    {
        $title = preg_replace('/\s+/u', ' ', trim($input['title'])) ?? '';
        $description = trim((string) ($input['description'] ?? ''));
        if (mb_strlen($title) < 2) {
            throw new HttpError('Даалгаврын нэрийг бичнэ үү.');
        }
        if (mb_strlen($title) > self::TITLE_MAX) {
            throw new HttpError('Нэр ' . self::TITLE_MAX . ' тэмдэгтээс ихгүй байна.');
        }
        if (mb_strlen($description) > self::DESCRIPTION_MAX) {
            throw new HttpError('Тайлбар ' . self::DESCRIPTION_MAX . ' тэмдэгтээс ихгүй байна.');
        }
        $deadline = $input['deadline'];
        $changed = ($deadline ? Clock::ms($deadline) : null) !== ($existingDeadline ? Clock::ms($existingDeadline) : null);
        $nowMs = Clock::ms($now);
        if ($deadline && $changed && Clock::ms($deadline) < $nowMs - 60_000) {
            throw new HttpError('Дуусах хугацаа өнгөрсөн цаг байж болохгүй.');
        }
        if ($deadline && Clock::ms($deadline) > $nowMs + 366 * 86400000) {
            throw new HttpError('Дуусах хугацаа нэг жилээс хэтрэхгүй байна.');
        }
        $ids = array_values(array_unique(array_filter($input['assigneeIds'], fn ($x) => is_string($x) && $x !== '')));
        if (!$ids) {
            throw new HttpError('Хариуцах ажилтныг сонгоно уу.');
        }
        if (count($ids) > 50) {
            throw new HttpError('Нэг даалгаварт 50-аас олон ажилтан сонгох боломжгүй.');
        }
        return ['title' => $title, 'description' => $description !== '' ? $description : null, 'deadline' => $deadline, 'ids' => $ids];
    }

    private static function assertInScope(Actor $actor, array $ids): void
    {
        if (!$ids) {
            return;
        }
        $ok = array_flip(Directory::filterEligible($actor, 'assign', $ids));
        foreach ($ids as $id) {
            if (!isset($ok[$id])) {
                throw new HttpError('Сонгосон ажилтны заримд нь даалгавар өгөх боломжгүй (эрхгүй, идэвхгүй эсвэл Timely-тэй холбогдоогүй).');
            }
        }
    }

    private static function event(string $taskId, ?string $assigneeId, string $actorId, string $action, ?string $from = null, ?string $to = null, ?string $note = null): void
    {
        Db::insert('task_events', [
            'taskId' => $taskId, 'assigneeId' => $assigneeId, 'actorId' => $actorId, 'action' => $action,
            'fromStatus' => $from, 'toStatus' => $to, 'note' => $note, 'createdAt' => Clock::db(),
        ]);
    }

    private static function notice(string $event, string $employeeId, string $dedupe, string $taskId, string $actorId): array
    {
        return ['event' => $event, 'employeeId' => $employeeId, 'dedupeKey' => $dedupe, 'entityType' => 'TASK', 'entityId' => $taskId, 'createdById' => $actorId];
    }

    // ------------------------------------------------------------------ manager actions

    public static function create(Actor $actor, array $input, ?DateTimeImmutable $now = null): string
    {
        $now ??= Clock::now();
        if (!$actor->isManager()) {
            throw new HttpError('Даалгавар өгөх эрх танд алга.');
        }
        $v = self::cleanInput($input, $now);
        self::assertInScope($actor, $v['ids']);
        $taskId = self::withUniqueCode('T', fn (string $code) => Db::transaction(function () use ($code, $v, $actor, $now) {
            $ts = Clock::db($now);
            $id = Db::insert('tasks', [
                'code' => $code, 'title' => $v['title'], 'description' => $v['description'],
                'deadline' => $v['deadline'] ? Clock::db($v['deadline']) : null, 'creatorId' => $actor->id,
                'createdAt' => $ts, 'updatedAt' => $ts,
            ]);
            $notices = [];
            foreach ($v['ids'] as $employeeId) {
                $aid = Db::insert('task_assignees', [
                    'taskId' => $id, 'employeeId' => $employeeId, 'dueAt' => $v['deadline'] ? Clock::db($v['deadline']) : null,
                    'createdAt' => $ts, 'updatedAt' => $ts,
                ]);
                if ($employeeId !== $actor->id) {
                    $notices[] = self::notice('TASK_ASSIGNED', $employeeId, "TASK_ASSIGNED:$aid", $id, $actor->id);
                }
            }
            self::event($id, null, $actor->id, 'CREATED', null, 'NEW');
            Outbox::enqueue($notices);
            Audit::log($actor->id, 'TASK_CREATED', 'TASK', $id, ['assignees' => count($v['ids'])]);
            return $id;
        }));
        Outbox::kick();
        return $taskId;
    }

    /** @return array<string,mixed>|null task row with 'assignees' */
    public static function loadWithAssignees(string $taskId): ?array
    {
        $task = Db::one('SELECT * FROM tasks WHERE id = ?', [$taskId]);
        if (!$task) {
            return null;
        }
        $task['assignees'] = Db::all('SELECT * FROM task_assignees WHERE taskId = ? ORDER BY createdAt ASC', [$taskId]);
        return $task;
    }

    public static function canManage(Actor $actor, array $task): bool
    {
        if (!$actor->isManager()) {
            return false;
        }
        if ($task['creatorId'] === $actor->id) {
            return true;
        }
        $scope = array_flip(Access::managedEmployeeIds($actor));
        if (!$task['assignees']) {
            return false;
        }
        foreach ($task['assignees'] as $a) {
            if (!isset($scope[$a['employeeId']])) {
                return false;
            }
        }
        return true;
    }

    private static function loadManaged(Actor $actor, string $taskId): array
    {
        $task = self::loadWithAssignees($taskId);
        if (!$task || !self::canManage($actor, $task)) {
            throw new HttpError('Даалгавар олдсонгүй.');
        }
        return $task;
    }

    public static function update(Actor $actor, string $taskId, array $input, ?DateTimeImmutable $now = null): void
    {
        $now ??= Clock::now();
        $task = self::loadManaged($actor, $taskId);
        if ($task['status'] !== 'ACTIVE') {
            throw new HttpError('Цуцалсан даалгаврыг засах боломжгүй.');
        }
        $oldDeadline = Clock::fromDb($task['deadline']);
        $v = self::cleanInput($input, $now, $oldDeadline);
        $current = [];
        foreach ($task['assignees'] as $a) {
            if ($a['status'] !== 'CANCELLED') {
                $current[$a['employeeId']] = $a;
            }
        }
        $added = array_values(array_filter($v['ids'], fn ($id) => !isset($current[$id])));
        $removed = array_values(array_filter($current, fn ($a) => !in_array($a['employeeId'], $v['ids'], true)));
        foreach ($removed as $a) {
            if ($a['status'] === 'DONE') {
                throw new HttpError('Ажлаа дуусгасан ажилтныг хасах боломжгүй.');
            }
        }
        self::assertInScope($actor, $added);
        $changed = [];
        if ($v['title'] !== $task['title']) {
            $changed[] = 'нэр';
        }
        if (($v['description'] ?? null) !== ($task['description'] ?? null)) {
            $changed[] = 'тайлбар';
        }
        $deadlineChanged = ($v['deadline'] ? Clock::ms($v['deadline']) : null) !== ($oldDeadline ? Clock::ms($oldDeadline) : null);
        if ($deadlineChanged) {
            $changed[] = 'хугацаа';
        }
        if (!$changed && !$added && !$removed) {
            return;
        }
        $removedIds = array_column($removed, 'id');
        Db::transaction(function () use ($task, $v, $actor, $changed, $deadlineChanged, $current, $removed, $removedIds, $added) {
            $stamp = Clock::now();
            $ts = Clock::db($stamp);
            $due = $v['deadline'] ? Clock::db($v['deadline']) : null;
            Db::update('tasks', ['title' => $v['title'], 'description' => $v['description'], 'deadline' => $due, 'updatedAt' => $ts], ['id' => $task['id']]);
            if ($deadlineChanged) {
                Db::run("UPDATE task_assignees SET dueAt = ?, updatedAt = ? WHERE taskId = ? AND status IN ('NEW','ACCEPTED','IN_PROGRESS')", [$due, $ts, $task['id']]);
            }
            $notices = [];
            if ($changed) {
                self::event($task['id'], null, $actor->id, 'UPDATED', null, null, 'Өөрчилсөн: ' . implode(', ', $changed));
                foreach ($current as $a) {
                    if (!in_array($a['id'], $removedIds, true) && self::isOpen($a['status']) && $a['employeeId'] !== $actor->id) {
                        $notices[] = self::notice('TASK_UPDATED', $a['employeeId'], "TASK_UPDATED:{$a['id']}:" . Clock::ms($stamp), $task['id'], $actor->id);
                    }
                }
            }
            foreach ($removed as $a) {
                Db::update('task_assignees', ['status' => 'CANCELLED', 'updatedAt' => $ts], ['id' => $a['id']]);
                self::event($task['id'], $a['id'], $actor->id, 'UNASSIGNED', $a['status'], 'CANCELLED');
                if ($a['employeeId'] !== $actor->id) {
                    $notices[] = self::notice('TASK_CANCELLED', $a['employeeId'], "TASK_CANCELLED:{$a['id']}", $task['id'], $actor->id);
                }
            }
            foreach ($added as $employeeId) {
                $prev = null; // re-adding a cancelled person
                foreach ($task['assignees'] as $a) {
                    if ($a['employeeId'] === $employeeId) {
                        $prev = $a;
                        break;
                    }
                }
                if ($prev) {
                    Db::update('task_assignees', [
                        'status' => 'NEW', 'dueAt' => $due, 'acceptedAt' => null, 'startedAt' => null, 'completedAt' => null,
                        'completionNote' => null, 'reviewStatus' => null, 'updatedAt' => $ts,
                    ], ['id' => $prev['id']]);
                    $rowId = $prev['id'];
                } else {
                    $rowId = Db::insert('task_assignees', ['taskId' => $task['id'], 'employeeId' => $employeeId, 'dueAt' => $due, 'createdAt' => $ts, 'updatedAt' => $ts]);
                }
                self::event($task['id'], $rowId, $actor->id, 'ASSIGNED', null, 'NEW');
                if ($employeeId !== $actor->id) {
                    $notices[] = self::notice('TASK_ASSIGNED', $employeeId, "TASK_ASSIGNED:$rowId:" . Clock::ms(), $task['id'], $actor->id);
                }
            }
            Outbox::enqueue($notices);
            Audit::log($actor->id, 'TASK_UPDATED', 'TASK', $task['id'], ['changed' => $changed, 'added' => count($added), 'removed' => count($removed)]);
        });
        Outbox::kick();
    }

    public static function cancel(Actor $actor, string $taskId, ?string $reason, ?DateTimeImmutable $now = null): void
    {
        $now ??= Clock::now();
        $task = self::loadManaged($actor, $taskId);
        $note = self::clean((string) $reason);
        Db::transaction(function () use ($task, $actor, $note, $now) {
            $ts = Clock::db($now);
            $n = Db::run("UPDATE tasks SET status = 'CANCELLED', cancelledAt = ?, cancelReason = ?, updatedAt = ? WHERE id = ? AND status = 'ACTIVE'", [$ts, $note, Clock::db(), $task['id']])->rowCount();
            if ($n !== 1) {
                throw new HttpError('Энэ даалгавар аль хэдийн цуцлагдсан байна.');
            }
            $open = array_values(array_filter($task['assignees'], fn ($a) => self::isOpen($a['status'])));
            if ($open) {
                $ids = array_column($open, 'id');
                Db::run("UPDATE task_assignees SET status = 'CANCELLED', updatedAt = ? WHERE id IN (" . Db::in($ids) . ')', [Clock::db(), ...$ids]);
            }
            self::event($task['id'], null, $actor->id, 'CANCELLED', null, 'CANCELLED', $note);
            $notices = [];
            foreach ($open as $a) {
                if ($a['employeeId'] !== $actor->id) {
                    $notices[] = self::notice('TASK_CANCELLED', $a['employeeId'], "TASK_CANCELLED:{$a['id']}", $task['id'], $actor->id);
                }
            }
            Outbox::enqueue($notices);
            Audit::log($actor->id, 'TASK_CANCELLED', 'TASK', $task['id'], ['reason' => $note]);
        });
        Outbox::kick();
    }

    public static function review(Actor $actor, string $assigneeId, string $decision, ?string $note, ?DateTimeImmutable $now = null): void
    {
        $now ??= Clock::now();
        $row = Db::one('SELECT * FROM task_assignees WHERE id = ?', [$assigneeId]);
        if (!$row) {
            throw new HttpError('Даалгавар олдсонгүй.');
        }
        $task = self::loadManaged($actor, $row['taskId']);
        if ($task['status'] !== 'ACTIVE') {
            throw new HttpError('Цуцалсан даалгавар байна.');
        }
        $cleanNote = self::clean((string) $note);
        Db::transaction(function () use ($row, $task, $actor, $decision, $cleanNote, $now) {
            $ts = Clock::db($now);
            if ($decision === 'APPROVE') {
                $n = Db::run(
                    "UPDATE task_assignees SET reviewStatus = 'APPROVED', reviewedAt = ?, reviewedById = ?, reviewNote = ?, updatedAt = ? WHERE id = ? AND status = 'DONE' AND reviewStatus IS NULL",
                    [$ts, $actor->id, $cleanNote, Clock::db(), $row['id']],
                )->rowCount();
            } else {
                $n = Db::run(
                    "UPDATE task_assignees SET status = 'IN_PROGRESS', reviewStatus = NULL, reviewedAt = ?, reviewedById = ?, reviewNote = ?, completedAt = NULL, updatedAt = ? WHERE id = ? AND status = 'DONE' AND reviewStatus IS NULL",
                    [$ts, $actor->id, $cleanNote, Clock::db(), $row['id']],
                )->rowCount();
            }
            if ($n !== 1) {
                throw new HttpError('Энэ ажлыг аль хэдийн хянасан байна.');
            }
            self::event($task['id'], $row['id'], $actor->id, $decision === 'APPROVE' ? 'APPROVED' : 'RETURNED', 'DONE', $decision === 'APPROVE' ? 'DONE' : 'IN_PROGRESS', $cleanNote);
            if ($decision === 'RETURN' && $row['employeeId'] !== $actor->id) {
                Outbox::enqueue([self::notice('TASK_RETURNED', $row['employeeId'], "TASK_RETURNED:{$row['id']}:" . Clock::ms($now), $task['id'], $actor->id)]);
            }
            Audit::log($actor->id, $decision === 'APPROVE' ? 'TASK_APPROVED' : 'TASK_RETURNED', 'TASK_ASSIGNEE', $row['id']);
        });
        Outbox::kick();
    }

    // ------------------------------------------------------------------ employee actions

    public static function changeMyStatus(Actor $actor, string $assigneeId, string $to, ?string $note, ?DateTimeImmutable $now = null): void
    {
        $now ??= Clock::now();
        if (!in_array($to, self::STATUSES, true)) {
            throw new HttpError('Буруу төлөв.');
        }
        $row = Db::one('SELECT a.*, t.status AS taskStatus, t.creatorId FROM task_assignees a JOIN tasks t ON t.id = a.taskId WHERE a.id = ?', [$assigneeId]);
        if (!$row || $row['employeeId'] !== $actor->id) {
            throw new HttpError('Даалгавар олдсонгүй.');
        }
        if ($row['taskStatus'] !== 'ACTIVE') {
            throw new HttpError('Энэ даалгавар цуцлагдсан байна.');
        }
        $from = $row['status'];
        if (!in_array($to, self::TRANSITIONS[$from] ?? [], true)) {
            throw new HttpError('Энэ төлөв рүү шилжүүлэх боломжгүй.');
        }
        $cleanNote = self::clean((string) $note);
        $ts = Clock::db($now);
        $data = ['status' => $to];
        if ($to === 'ACCEPTED') {
            $data['acceptedAt'] = $ts;
        }
        if ($to === 'IN_PROGRESS') {
            $data['startedAt'] = $row['startedAt'] ?? $ts;
            if (!$row['acceptedAt']) {
                $data['acceptedAt'] = $ts;
            }
        }
        if ($to === 'DONE') {
            $data['completedAt'] = $ts;
            $data['completionNote'] = $cleanNote;
            $data['reviewStatus'] = null;
        }
        $action = $to === 'ACCEPTED' ? 'ACCEPTED' : ($to === 'IN_PROGRESS' ? 'STARTED' : 'COMPLETED');
        Db::transaction(function () use ($row, $from, $to, $data, $actor, $action, $cleanNote, $now) {
            $n = Db::update('task_assignees', $data, ['id' => $row['id'], 'status' => $from], true);
            if ($n !== 1) {
                throw new HttpError('Төлөв өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү.');
            }
            self::event($row['taskId'], $row['id'], $actor->id, $action, $from, $to, $to === 'DONE' ? $cleanNote : null);
            if ($to === 'DONE' && $row['creatorId'] !== $actor->id) {
                Outbox::enqueue([self::notice('TASK_REVIEW', $row['creatorId'], "TASK_REVIEW:{$row['id']}:" . Clock::ms($now), $row['taskId'], $actor->id)]);
            }
            Audit::log($actor->id, "TASK_$action", 'TASK_ASSIGNEE', $row['id']);
        });
        Outbox::kick();
    }
}
