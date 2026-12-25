<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Actor;
use App\Auth\Sessions;
use App\Auth\AuthService;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Support\Clock;
use App\Support\Db;
use App\Support\Links;
use App\Work\Directory;
use App\Work\Requests;
use App\Work\Tasks;

/**
 * Employee work area: home, tasks, requests, inbox and /n/{id}
 * (src/app/(app)/*, src/app/actions/work.ts, markRead* in actions/push.ts,
 * src/app/n/[id]/route.ts). Dates are ISO-8601 UTC strings.
 */
final class WorkController
{
    private static function actor(Request $req): Actor
    {
        return $req->attrs['actor'];
    }

    private static function person(array $r, string $prefix): ?array
    {
        if (($r[$prefix . 'FullName'] ?? null) === null) {
            return null;
        }
        return ['fullName' => $r[$prefix . 'FullName'], 'firstName' => $r[$prefix . 'FirstName'], 'lastName' => $r[$prefix . 'LastName']];
    }

    // ------------------------------------------------------------------ assignments (MyTaskCard)

    private const ASSIGNMENT_SQL = "SELECT a.id, a.status, a.dueAt, a.createdAt, a.updatedAt, a.completedAt, t.id AS taskId, t.title, t.status AS taskStatus,
                c.fullName AS cFullName, c.firstName AS cFirstName, c.lastName AS cLastName
         FROM task_assignees a JOIN tasks t ON t.id = a.taskId JOIN employees c ON c.id = t.creatorId";

    private static function assignmentView(array $r): array
    {
        return [
            'id' => $r['id'],
            'status' => $r['status'],
            'dueAt' => Clock::isoFromDb($r['dueAt']),
            'createdAt' => Clock::isoFromDb($r['createdAt']),
            'task' => ['id' => $r['taskId'], 'title' => $r['title'], 'status' => $r['taskStatus'], 'creator' => self::person($r, 'c')],
        ];
    }

    /** Overdue first, then by due date (none last), then newest (sortAssignments). */
    private static function sortAssignments(array $rows): array
    {
        $now = Clock::now();
        $rank = fn ($r) => Tasks::isOverdue($r, $now) ? 0 : (Tasks::isOpen($r['status']) ? 1 : 2);
        usort($rows, function ($a, $b) use ($rank) {
            $d = $rank($a) <=> $rank($b);
            if ($d) {
                return $d;
            }
            $da = $a['dueAt'] ? Clock::ms(Clock::fromDb($a['dueAt'])) : PHP_INT_MAX;
            $db = $b['dueAt'] ? Clock::ms(Clock::fromDb($b['dueAt'])) : PHP_INT_MAX;
            return ($da <=> $db) ?: (Clock::ms(Clock::fromDb($b['createdAt'])) <=> Clock::ms(Clock::fromDb($a['createdAt'])));
        });
        return $rows;
    }

    private static function myAssignments(string $actorId, string $filter): array
    {
        $where = 'a.employeeId = ?';
        if ($filter === 'open') {
            $where .= " AND a.status IN ('NEW','ACCEPTED','IN_PROGRESS')";
        } elseif ($filter === 'done') {
            $where .= " AND a.status = 'DONE'";
        } elseif ($filter === 'cancelled') {
            $where .= " AND a.status = 'CANCELLED'";
        }
        $rows = Db::all(self::ASSIGNMENT_SQL . " WHERE $where ORDER BY a.updatedAt DESC LIMIT 200", [$actorId]);
        return array_map([self::class, 'assignmentView'], self::sortAssignments($rows));
    }

    // ------------------------------------------------------------------ managed tasks (ManagedTaskCard)

    private static function tasksWithAssignees(string $where, array $params, int $limit = 200): array
    {
        $tasks = Db::all("SELECT id, code, title, status, deadline, createdAt FROM tasks WHERE $where ORDER BY createdAt DESC LIMIT $limit", $params);
        if (!$tasks) {
            return [];
        }
        $ids = array_column($tasks, 'id');
        $byTask = [];
        foreach (Db::all(
            'SELECT a.id, a.taskId, a.employeeId, a.status, a.dueAt, a.reviewStatus, e.id AS eId, e.fullName AS eFullName, e.firstName AS eFirstName, e.lastName AS eLastName
             FROM task_assignees a JOIN employees e ON e.id = a.employeeId WHERE a.taskId IN (' . Db::in($ids) . ') ORDER BY a.createdAt ASC',
            $ids,
        ) as $a) {
            $byTask[$a['taskId']][] = $a;
        }
        return array_map(fn ($t) => [
            'id' => $t['id'],
            'title' => $t['title'],
            'status' => $t['status'],
            'deadline' => Clock::isoFromDb($t['deadline']),
            'createdAt' => Clock::isoFromDb($t['createdAt']),
            'assignees' => array_map(fn ($a) => [
                'id' => $a['id'],
                'employeeId' => $a['employeeId'],
                'status' => $a['status'],
                'dueAt' => Clock::isoFromDb($a['dueAt']),
                'reviewStatus' => $a['reviewStatus'],
                'employee' => ['id' => $a['eId']] + self::person($a, 'e'),
            ], $byTask[$t['id']] ?? []),
        ], $tasks);
    }

    private static function tasksCreatedBy(Actor $actor, string $filter): array
    {
        if (!$actor->isManager()) {
            return [];
        }
        $where = 'creatorId = ?';
        if ($filter === 'cancelled') {
            $where .= " AND status = 'CANCELLED'";
        } elseif ($filter !== 'all') {
            $where .= " AND status = 'ACTIVE'";
        }
        $tasks = self::tasksWithAssignees($where, [$actor->id]);
        $active = fn ($t) => array_values(array_filter($t['assignees'], fn ($a) => $a['status'] !== 'CANCELLED'));
        return array_values(array_filter($tasks, function ($t) use ($filter, $active) {
            $act = $active($t);
            return match ($filter) {
                'open' => (bool) array_filter($act, fn ($a) => Tasks::isOpen($a['status'])),
                'review' => (bool) array_filter($act, fn ($a) => $a['status'] === 'DONE' && !$a['reviewStatus']),
                'done' => $act && count(array_filter($act, fn ($a) => $a['status'] === 'DONE')) === count($act),
                default => true,
            };
        }));
    }

    // ------------------------------------------------------------------ pages

    public static function home(Request $req): Response
    {
        $u = self::actor($req);
        $now = Clock::now();
        $open = Db::all(self::ASSIGNMENT_SQL . " WHERE a.employeeId = ? AND a.status IN ('NEW','ACCEPTED','IN_PROGRESS') AND t.status = 'ACTIVE' LIMIT 100", [$u->id]);
        $doneWeek = (int) Db::value("SELECT COUNT(*) FROM task_assignees WHERE employeeId = ? AND status = 'DONE' AND completedAt >= ?", [$u->id, Clock::db($now->modify('-7 days'))]);
        $counts = ['NEW' => 0, 'ACCEPTED' => 0, 'IN_PROGRESS' => 0];
        foreach ($open as $r) {
            $counts[$r['status']]++;
        }
        $sorted = self::sortAssignments($open);
        $soon = Clock::ms($now) + 24 * 3600_000;
        $urgent = [];
        $rest = [];
        foreach ($sorted as $r) {
            $due = $r['dueAt'] ? Clock::ms(Clock::fromDb($r['dueAt'])) : null;
            if (Tasks::isOverdue($r, $now) || ($due !== null && $due <= $soon)) {
                $urgent[] = self::assignmentView($r);
            } else {
                $rest[] = self::assignmentView($r);
            }
        }
        $review = [];
        $pending = 0;
        if ($u->isManager()) {
            $review = self::tasksCreatedBy($u, 'review');
            $pending = (int) Db::value("SELECT COUNT(*) FROM requests WHERE recipientId = ? AND status = 'PENDING'", [$u->id]);
        }
        return Response::json([
            'urgent' => $urgent,
            'rest' => $rest,
            'counts' => ['new' => $counts['NEW'], 'accepted' => $counts['ACCEPTED'], 'inProgress' => $counts['IN_PROGRESS'], 'doneWeek' => $doneWeek],
            'review' => $review,
            'pendingRequests' => $pending,
            'now' => Clock::iso($now),
        ]);
    }

    public static function tasks(Request $req): Response
    {
        $u = self::actor($req);
        $tab = $u->isManager() && $req->query('tab') === 'assigned' ? 'assigned' : 'mine';
        $f = (string) $req->query('filter');
        if ($tab === 'assigned') {
            $filter = in_array($f, ['open', 'review', 'done', 'cancelled'], true) ? $f : 'open';
            return Response::json(['tab' => $tab, 'filter' => $filter, 'tasks' => self::tasksCreatedBy($u, $filter)]);
        }
        $filter = in_array($f, ['open', 'done', 'cancelled'], true) ? $f : 'open';
        return Response::json(['tab' => $tab, 'filter' => $filter, 'rows' => self::myAssignments($u->id, $filter)]);
    }

    public static function task(Request $req): Response
    {
        $u = self::actor($req);
        $id = $req->params['id'];
        $task = Tasks::loadWithAssignees($id);
        if (!$task) {
            throw HttpError::notFound();
        }
        $mine = null;
        foreach ($task['assignees'] as $a) {
            if ($a['employeeId'] === $u->id) {
                $mine = $a;
            }
        }
        $canManage = Tasks::canManage($u, $task);
        if (!$mine && !$canManage) {
            throw HttpError::notFound();
        }
        $creator = Db::one('SELECT id, fullName, firstName, lastName FROM employees WHERE id = ?', [$task['creatorId']]);
        $people = Db::all('SELECT id, fullName, firstName, lastName, position FROM employees WHERE id IN (' . Db::in(array_column($task['assignees'], 'employeeId')) . ')', array_column($task['assignees'], 'employeeId'));
        $byId = array_column($people, null, 'id');
        $events = Db::all(
            'SELECT ev.id, ev.assigneeId, ev.action, ev.note, ev.createdAt, e.fullName AS aFullName, e.firstName AS aFirstName, e.lastName AS aLastName
             FROM task_events ev LEFT JOIN employees e ON e.id = ev.actorId WHERE ev.taskId = ? ORDER BY ev.createdAt DESC LIMIT 50',
            [$id],
        );
        if (!$canManage) {
            // Employees see only their own row and history about it.
            $events = array_values(array_filter($events, fn ($e) => $e['assigneeId'] === null || $e['assigneeId'] === $mine['id']));
        }
        $assignee = fn ($a) => [
            'id' => $a['id'],
            'employeeId' => $a['employeeId'],
            'status' => $a['status'],
            'dueAt' => Clock::isoFromDb($a['dueAt']),
            'completionNote' => $a['completionNote'],
            'reviewStatus' => $a['reviewStatus'],
            'reviewNote' => $a['reviewNote'],
            'employee' => $byId[$a['employeeId']] ?? null,
        ];
        return Response::json([
            'userId' => $u->id,
            'canManage' => $canManage,
            'mine' => $mine ? $assignee($mine) : null,
            'task' => [
                'id' => $task['id'],
                'title' => $task['title'],
                'description' => $task['description'],
                'status' => $task['status'],
                'cancelReason' => $task['cancelReason'],
                'deadline' => Clock::isoFromDb($task['deadline']),
                'createdAt' => Clock::isoFromDb($task['createdAt']),
                'creator' => $creator,
                'assignees' => $canManage ? array_map($assignee, $task['assignees']) : [],
                'events' => array_map(fn ($e) => [
                    'id' => $e['id'],
                    'action' => $e['action'],
                    'note' => $e['note'],
                    'createdAt' => Clock::isoFromDb($e['createdAt']),
                    'actor' => self::person($e, 'a'),
                ], $events),
            ],
        ]);
    }

    private static function assignPeople(Actor $u): array
    {
        return array_map(fn ($p) => $p['id'] === $u->id ? ['name' => $p['name'] . ' (би)'] + $p : $p, Directory::pickerPeople($u, 'assign'));
    }

    public static function taskNewForm(Request $req): Response
    {
        $u = self::actor($req);
        if (!$u->isManager()) {
            throw HttpError::notFound();
        }
        return Response::json(['people' => self::assignPeople($u)]);
    }

    public static function taskEditForm(Request $req): Response
    {
        $u = self::actor($req);
        $task = Tasks::loadWithAssignees($req->params['id']);
        if (!$task || $task['status'] !== 'ACTIVE' || !Tasks::canManage($u, $task)) {
            throw HttpError::notFound();
        }
        $scoped = self::assignPeople($u);
        $scopedIds = array_flip(array_column($scoped, 'id'));
        $current = array_values(array_filter($task['assignees'], fn ($a) => $a['status'] !== 'CANCELLED'));
        $people = $scoped;
        foreach ($current as $a) {
            if (!isset($scopedIds[$a['employeeId']])) {
                $e = Db::one('SELECT fullName, position FROM employees WHERE id = ?', [$a['employeeId']]);
                $people[] = ['id' => $a['employeeId'], 'name' => $e['fullName'] ?? '', 'department' => null, 'departmentId' => null, 'position' => $e['position'] ?? null];
            }
        }
        return Response::json([
            'task' => ['id' => $task['id'], 'title' => $task['title'], 'description' => $task['description'] ?? '', 'deadline' => Clock::isoFromDb($task['deadline'])],
            'people' => $people,
            'assignees' => array_column($current, 'employeeId'),
        ]);
    }

    // ------------------------------------------------------------------ task mutations

    private static function taskInput(Request $req): array
    {
        $raw = $req->str('deadline', 40);
        $deadline = $raw !== '' ? Clock::parseInput($raw) : null;
        if ($raw !== '' && !$deadline) {
            throw new HttpError('Дуусах хугацаа буруу байна.');
        }
        return ['title' => $req->str('title'), 'description' => $req->str('description'), 'deadline' => $deadline, 'assigneeIds' => $req->list('assignees', 200)];
    }

    public static function createTask(Request $req): Response
    {
        $id = Tasks::create(self::actor($req), self::taskInput($req));
        return Response::ok('Хадгаллаа.', ['redirect' => "/tasks/$id?ok=task_created"]);
    }

    public static function updateTask(Request $req): Response
    {
        $id = $req->params['id'];
        Tasks::update(self::actor($req), $id, self::taskInput($req));
        return Response::ok('Хадгаллаа.', ['redirect' => "/tasks/$id?ok=task_updated"]);
    }

    public static function cancelTask(Request $req): Response
    {
        Tasks::cancel(self::actor($req), $req->params['id'], $req->str('reason'));
        return Response::ok('Даалгаврыг цуцаллаа.');
    }

    public static function changeStatus(Request $req): Response
    {
        $to = $req->str('to', 20);
        Tasks::changeMyStatus(self::actor($req), $req->params['id'], $to, $req->str('note'));
        return Response::ok(isset(Tasks::STATUS_LABELS[$to]) ? 'Төлөв: ' . Tasks::STATUS_LABELS[$to] : 'Хадгаллаа.');
    }

    public static function review(Request $req): Response
    {
        $decision = $req->str('decision', 10) === 'RETURN' ? 'RETURN' : 'APPROVE';
        Tasks::review(self::actor($req), $req->params['id'], $decision, $req->str('note'));
        return Response::ok($decision === 'APPROVE' ? 'Ажлыг хүлээн зөвшөөрлөө.' : 'Ажлыг дахин хийлгэхээр буцаалаа.');
    }

    // ------------------------------------------------------------------ requests

    private static function requestRows(string $where, array $params, string $order): array
    {
        $rows = Db::all(
            "SELECT r.id, r.code, r.type, r.body, r.status, r.requestedDueAt, r.decisionNote, r.createdAt,
                    q.fullName AS qFullName, q.firstName AS qFirstName, q.lastName AS qLastName, q.position AS qPosition,
                    p.fullName AS pFullName, p.firstName AS pFirstName, p.lastName AS pLastName,
                    t.id AS taskId, t.title AS taskTitle, a.dueAt AS assigneeDueAt
             FROM requests r JOIN employees q ON q.id = r.requesterId JOIN employees p ON p.id = r.recipientId
             LEFT JOIN tasks t ON t.id = r.taskId LEFT JOIN task_assignees a ON a.id = r.assigneeId
             WHERE $where ORDER BY r.createdAt $order LIMIT 100",
            $params,
        );
        return array_map(fn ($r) => [
            'id' => $r['id'],
            'type' => $r['type'],
            'body' => $r['body'],
            'status' => $r['status'],
            'requestedDueAt' => Clock::isoFromDb($r['requestedDueAt']),
            'decisionNote' => $r['decisionNote'],
            'createdAt' => Clock::isoFromDb($r['createdAt']),
            'requester' => self::person($r, 'q') + ['position' => $r['qPosition']],
            'recipient' => self::person($r, 'p'),
            'task' => $r['taskId'] ? ['id' => $r['taskId'], 'title' => $r['taskTitle']] : null,
            'assignee' => $r['taskId'] !== null || $r['assigneeDueAt'] !== null ? ['dueAt' => Clock::isoFromDb($r['assigneeDueAt'])] : null,
        ], $rows);
    }

    public static function requests(Request $req): Response
    {
        $u = self::actor($req);
        $t = (string) $req->query('tab');
        $tab = $u->isManager() ? ($t === 'mine' ? 'mine' : ($t === 'decided' ? 'decided' : 'inbox')) : 'mine';
        if ($tab === 'inbox') {
            $list = self::requestRows("r.recipientId = ? AND r.status = 'PENDING'", [$u->id], 'ASC');
        } elseif ($tab === 'decided') {
            $list = self::requestRows("r.recipientId = ? AND r.status IN ('APPROVED','REJECTED')", [$u->id], 'DESC');
        } else {
            $list = self::requestRows('r.requesterId = ?', [$u->id], 'DESC');
        }
        return Response::json(['tab' => $tab, 'list' => $list]);
    }

    public static function requestForm(Request $req): Response
    {
        $u = self::actor($req);
        $rows = Db::all(
            "SELECT a.id, a.status, a.dueAt, t.title FROM task_assignees a JOIN tasks t ON t.id = a.taskId
             WHERE a.employeeId = ? AND a.status <> 'CANCELLED' AND t.status = 'ACTIVE' ORDER BY a.createdAt DESC LIMIT 100",
            [$u->id],
        );
        return Response::json(['tasks' => array_map(fn ($r) => ['id' => $r['id'], 'label' => $r['title'], 'dueAt' => Clock::isoFromDb($r['dueAt']), 'open' => $r['status'] !== 'DONE'], $rows)]);
    }

    public static function createRequest(Request $req): Response
    {
        $raw = $req->str('requestedDueAt', 40);
        $due = $raw !== '' ? Clock::parseInput($raw) : null;
        if ($raw !== '' && !$due) {
            throw new HttpError('Шинэ хугацаа буруу байна.');
        }
        Requests::create(self::actor($req), ['type' => $req->str('type', 40), 'assigneeId' => $req->str('assigneeId', 64) ?: null, 'body' => $req->str('body'), 'requestedDueAt' => $due]);
        return Response::ok('Хадгаллаа.', ['redirect' => '/requests?tab=mine&ok=request_created']);
    }

    public static function decideRequest(Request $req): Response
    {
        $decision = $req->str('decision', 10) === 'REJECT' ? 'REJECT' : 'APPROVE';
        Requests::decide(self::actor($req), $req->params['id'], $decision, $req->str('note'));
        return Response::ok($decision === 'APPROVE' ? 'Хүсэлтийг зөвшөөрлөө.' : 'Хүсэлтийг татгалзлаа.');
    }

    public static function cancelRequest(Request $req): Response
    {
        Requests::cancel(self::actor($req), $req->params['id']);
        return Response::ok('Хүсэлтийг цуцаллаа.');
    }

    // ------------------------------------------------------------------ inbox

    public const INBOX_PAGE = 20;

    public static function inbox(Request $req): Response
    {
        $u = self::actor($req);
        $unreadOnly = $req->query('filter') === 'unread';
        $where = 'employeeId = ?' . ($unreadOnly ? ' AND readAt IS NULL' : '');
        $total = (int) Db::value("SELECT COUNT(*) FROM inbox_notifications WHERE $where", [$u->id]);
        $unread = (int) Db::value('SELECT COUNT(*) FROM inbox_notifications WHERE employeeId = ? AND readAt IS NULL', [$u->id]);
        $pages = max(1, (int) ceil($total / self::INBOX_PAGE));
        $page = min($pages, max(1, (int) $req->query('page')));
        $offset = ($page - 1) * self::INBOX_PAGE;
        $items = Db::all("SELECT id, title, body, category, createdAt, readAt, link FROM inbox_notifications WHERE $where ORDER BY createdAt DESC LIMIT " . self::INBOX_PAGE . " OFFSET $offset", [$u->id]);
        return Response::json([
            'total' => $total,
            'unread' => $unread,
            'page' => $page,
            'pages' => $pages,
            'items' => array_map(fn ($n) => ['createdAt' => Clock::isoFromDb($n['createdAt']), 'readAt' => Clock::isoFromDb($n['readAt'])] + $n, $items),
        ]);
    }

    public static function markRead(Request $req): Response
    {
        $u = self::actor($req);
        Db::run('UPDATE inbox_notifications SET readAt = ? WHERE id = ? AND employeeId = ? AND readAt IS NULL', [Clock::db(), $req->params['id'], $u->id]);
        return Response::ok('');
    }

    public static function markAllRead(Request $req): Response
    {
        $u = self::actor($req);
        $n = Db::run('UPDATE inbox_notifications SET readAt = ? WHERE employeeId = ? AND readAt IS NULL', [Clock::db(), $u->id])->rowCount();
        return Response::ok("$n мэдэгдлийг уншсан болголоо.");
    }

    /**
     * GET /n/{id}: notification deep link (Web Push tap / inbox). Only marks
     * read/clicked, never changes a business record. Signed out → login and back.
     */
    public static function openNotification(Request $req): Response
    {
        $id = (string) ($req->params['id'] ?? '');
        $session = Sessions::resolve($req->cookie(Sessions::COOKIE));
        $to = fn (string $path): Response => Response::redirect($path, 303); // private, no-store by default
        if (!$session) {
            return $to('/login?next=' . rawurlencode('/n/' . (preg_match('/^[A-Za-z0-9-]{1,64}$/', $id) ? $id : '')));
        }
        /** @var Actor $u */
        $u = $session['actor'];
        if ($u->mustChangePassword) {
            return $to(AuthService::PASSWORD_CHANGE_PATH);
        }
        if (!preg_match('/^[A-Za-z0-9-]{1,64}$/', $id)) {
            return $to('/notifications?missing=1');
        }
        $item = Db::one('SELECT id, link, readAt FROM inbox_notifications WHERE id = ? AND employeeId = ?', [$id, $u->id]);
        if (!$item) {
            return $to('/notifications?missing=1');
        }
        $now = Clock::db();
        Db::run('UPDATE inbox_notifications SET clickedAt = ?, readAt = COALESCE(readAt, ?) WHERE id = ?', [$now, $now, $item['id']]);
        return $to(Links::safeAppPath($item['link']) ?? '/notifications');
    }
}
