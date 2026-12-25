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
 * Work-related requests and manager decisions (port of src/server/requests.ts).
 * Attendance/leave requests stay in Timely.
 */
final class Requests
{
    public const TYPES = ['EXTEND_DEADLINE', 'CHANGE_TASK', 'ISSUE'];

    private static function isActiveManager(string $id): bool
    {
        return (bool) Db::value(
            "SELECT 1 FROM employees e WHERE e.id = ? AND e.isActive = 1 AND e.employmentStatus = 'ACTIVE' AND e.passwordHash IS NOT NULL
               AND EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = e.id AND r.code = 'MANAGER')",
            [$id],
        );
    }

    /** The task's creator, else the direct manager, else a manager whose scope covers the department. */
    public static function resolveApprover(Actor $actor, ?string $taskCreatorId): ?string
    {
        if ($taskCreatorId && $taskCreatorId !== $actor->id && self::isActiveManager($taskCreatorId)) {
            return $taskCreatorId;
        }
        $me = Db::one('SELECT managerId, departmentId FROM employees WHERE id = ?', [$actor->id]);
        if (!empty($me['managerId']) && $me['managerId'] !== $actor->id && self::isActiveManager($me['managerId'])) {
            return $me['managerId'];
        }
        if (!empty($me['departmentId'])) {
            $id = Db::value(
                "SELECT s.employeeId FROM manager_scopes s JOIN employees e ON e.id = s.employeeId
                 WHERE s.departmentId = ? AND s.employeeId <> ? AND e.isActive = 1 AND e.employmentStatus = 'ACTIVE' AND e.passwordHash IS NOT NULL
                   AND EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.roleId WHERE er.employeeId = e.id AND r.code = 'MANAGER')
                 ORDER BY s.createdAt ASC LIMIT 1",
                [$me['departmentId'], $actor->id],
            );
            if ($id) {
                return (string) $id;
            }
        }
        return null;
    }

    /** @param array{type:string,assigneeId:?string,body:string,requestedDueAt:?DateTimeImmutable} $input */
    public static function create(Actor $actor, array $input, ?DateTimeImmutable $now = null): string
    {
        $now ??= Clock::now();
        if (!in_array($input['type'], self::TYPES, true)) {
            throw new HttpError('Хүсэлтийн төрлийг сонгоно уу.');
        }
        $type = $input['type'];
        $body = trim($input['body']);
        if (mb_strlen($body) < 3) {
            throw new HttpError('Хүсэлтийн тайлбарыг бичнэ үү.');
        }
        if (mb_strlen($body) > Tasks::DESCRIPTION_MAX) {
            throw new HttpError('Тайлбар ' . Tasks::DESCRIPTION_MAX . ' тэмдэгтээс ихгүй байна.');
        }
        $row = null;
        if (!empty($input['assigneeId'])) {
            $row = Db::one('SELECT a.*, t.status AS taskStatus, t.creatorId FROM task_assignees a JOIN tasks t ON t.id = a.taskId WHERE a.id = ?', [$input['assigneeId']]);
            if (!$row || $row['employeeId'] !== $actor->id) {
                throw new HttpError('Ажил олдсонгүй.');
            }
            if ($row['taskStatus'] !== 'ACTIVE' || $row['status'] === 'CANCELLED') {
                throw new HttpError('Цуцлагдсан ажилд хүсэлт гаргах боломжгүй.');
            }
        }
        if (($type === 'EXTEND_DEADLINE' || $type === 'CHANGE_TASK') && !$row) {
            throw new HttpError('Аль ажлын тухай болохыг сонгоно уу.');
        }
        $requestedDueAt = null;
        if ($type === 'EXTEND_DEADLINE') {
            if (!Tasks::isOpen($row['status'])) {
                throw new HttpError('Дууссан ажлын хугацааг сунгах шаардлагагүй.');
            }
            $requestedDueAt = $input['requestedDueAt'] ?? null;
            if (!$requestedDueAt) {
                throw new HttpError('Шинэ дуусах хугацааг сонгоно уу.');
            }
            if ($requestedDueAt <= $now) {
                throw new HttpError('Шинэ хугацаа ирээдүйн цаг байх ёстой.');
            }
            $due = Clock::fromDb($row['dueAt']);
            if ($due && $requestedDueAt <= $due) {
                throw new HttpError('Шинэ хугацаа одоогийн хугацаанаас хойш байх ёстой.');
            }
        }
        if ($row && Db::value("SELECT 1 FROM requests WHERE requesterId = ? AND assigneeId = ? AND type = ? AND status = 'PENDING' LIMIT 1", [$actor->id, $row['id'], $type])) {
            throw new HttpError('Энэ ажлын талаар ижил хүсэлт хүлээгдэж байна.');
        }
        $recipientId = self::resolveApprover($actor, $row['creatorId'] ?? null);
        if (!$recipientId) {
            throw new HttpError('Танд хүсэлт хүлээн авах менежер тохируулагдаагүй байна. Системийн админд хандана уу.');
        }
        $id = Tasks::withUniqueCode('R', fn (string $code) => Db::transaction(function () use ($code, $type, $body, $actor, $recipientId, $row, $requestedDueAt) {
            $ts = Clock::db();
            $id = Db::insert('requests', [
                'code' => $code, 'type' => $type, 'body' => $body, 'requesterId' => $actor->id, 'recipientId' => $recipientId,
                'taskId' => $row['taskId'] ?? null, 'assigneeId' => $row['id'] ?? null,
                'requestedDueAt' => $requestedDueAt ? Clock::db($requestedDueAt) : null, 'createdAt' => $ts, 'updatedAt' => $ts,
            ]);
            Outbox::enqueue([['event' => 'REQUEST_NEW', 'employeeId' => $recipientId, 'dedupeKey' => "REQUEST_NEW:$id", 'entityType' => 'REQUEST', 'entityId' => $id, 'createdById' => $actor->id]]);
            Audit::log($actor->id, 'REQUEST_CREATED', 'REQUEST', $id, ['type' => $type]);
            return $id;
        }));
        Outbox::kick();
        return $id;
    }

    public static function canDecide(Actor $actor, array $req): bool
    {
        if (!$actor->isManager() || $req['recipientId'] !== $actor->id) {
            return false;
        }
        if (($req['taskCreatorId'] ?? null) === $actor->id) {
            return true;
        }
        return in_array($req['requesterId'], Access::managedEmployeeIds($actor), true);
    }

    public static function decide(Actor $actor, string $requestId, string $decision, ?string $note, ?DateTimeImmutable $now = null): void
    {
        $now ??= Clock::now();
        $req = Db::one(
            'SELECT r.*, t.creatorId AS taskCreatorId, t.status AS taskStatus, a.status AS assigneeStatus
             FROM requests r LEFT JOIN tasks t ON t.id = r.taskId LEFT JOIN task_assignees a ON a.id = r.assigneeId WHERE r.id = ?',
            [$requestId],
        );
        if (!$req || !self::canDecide($actor, $req)) {
            throw new HttpError('Хүсэлт олдсонгүй.');
        }
        $clean = mb_substr(trim((string) $note), 0, Tasks::NOTE_MAX);
        $clean = $clean === '' ? null : $clean;
        $status = $decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
        Db::transaction(function () use ($req, $actor, $decision, $clean, $status, $now) {
            $ts = Clock::db($now);
            // Conditional update: a second click / second manager cannot decide twice.
            $n = Db::run(
                "UPDATE requests SET status = ?, decidedAt = ?, decidedById = ?, decisionNote = ?, updatedAt = ? WHERE id = ? AND status = 'PENDING'",
                [$status, $ts, $actor->id, $clean, Clock::db(), $req['id']],
            )->rowCount();
            if ($n !== 1) {
                throw new HttpError('Энэ хүсэлтийг аль хэдийн шийдвэрлэсэн байна.');
            }
            if ($decision === 'APPROVE' && $req['type'] === 'EXTEND_DEADLINE' && $req['assigneeId'] && $req['requestedDueAt'] && $req['taskStatus'] === 'ACTIVE') {
                if (Tasks::isOpen((string) $req['assigneeStatus'])) {
                    Db::update('task_assignees', ['dueAt' => $req['requestedDueAt']], ['id' => $req['assigneeId']], true);
                    Db::insert('task_events', ['taskId' => $req['taskId'], 'assigneeId' => $req['assigneeId'], 'actorId' => $actor->id, 'action' => 'EXTENDED', 'note' => $clean, 'createdAt' => Clock::db()]);
                }
            }
            if ($decision === 'APPROVE' && $req['type'] === 'CHANGE_TASK' && $req['taskId'] && $req['taskStatus'] !== null) {
                Db::insert('task_events', ['taskId' => $req['taskId'], 'assigneeId' => $req['assigneeId'], 'actorId' => $actor->id, 'action' => 'CHANGE_APPROVED', 'note' => $clean, 'createdAt' => Clock::db()]);
            }
            Outbox::enqueue([[
                'event' => $decision === 'APPROVE' ? 'REQUEST_APPROVED' : 'REQUEST_REJECTED',
                'employeeId' => $req['requesterId'],
                'dedupeKey' => "REQUEST_DECIDED:{$req['id']}",
                'entityType' => 'REQUEST',
                'entityId' => $req['id'],
                'createdById' => $actor->id,
            ]]);
            Audit::log($actor->id, $decision === 'APPROVE' ? 'REQUEST_APPROVED' : 'REQUEST_REJECTED', 'REQUEST', $req['id'], ['type' => $req['type']]);
        });
        Outbox::kick();
    }

    public static function cancel(Actor $actor, string $requestId, ?DateTimeImmutable $now = null): void
    {
        $n = Db::run(
            "UPDATE requests SET status = 'CANCELLED', decidedAt = ?, updatedAt = ? WHERE id = ? AND requesterId = ? AND status = 'PENDING'",
            [Clock::db($now), Clock::db(), $requestId, $actor->id],
        )->rowCount();
        if ($n !== 1) {
            throw new HttpError('Хүсэлтийг цуцлах боломжгүй.');
        }
        Audit::log($actor->id, 'REQUEST_CANCELLED', 'REQUEST', $requestId);
    }
}
