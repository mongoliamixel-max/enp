// Task management. All rules are enforced here on the server:
//   * only MANAGERs create tasks, and only for employees in their scope;
//   * an employee changes only their own assignment, along EMPLOYEE_TRANSITIONS;
//   * a task is managed by its creator (or a manager whose scope covers every
//     assignee); everyone else gets "not found" (no IDOR information leak).
// Notifications are queued in the same transaction as the change.
import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { audit, isUniqueViolation } from "@/server/audit";
import { isManager, managedEmployeeIds, type Actor } from "@/server/access";
import { enqueue, kickDispatcher, type EnqueueItem } from "@/server/notifications/outbox";
import { filterEligible } from "@/server/directory";
import {
  DESCRIPTION_MAX,
  EMPLOYEE_TRANSITIONS,
  NOTE_MAX,
  OPEN_STATUSES,
  TITLE_MAX,
  isAssigneeStatus,
  type AssigneeStatus,
} from "@/lib/constants";

export class DomainError extends Error {}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function makeCode(prefix: string) {
  return `${prefix}-${Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % 32]).join("")}`;
}

export async function withUniqueCode<T>(prefix: string, create: (code: string) => Promise<T>): Promise<T> {
  for (let i = 0; i < 5; i++) {
    try {
      return await create(makeCode(prefix));
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  throw new DomainError("Дахин оролдоно уу.");
}

export function isOverdue(row: { status: string; dueAt: Date | null }, now = new Date()): boolean {
  return Boolean(row.dueAt && row.dueAt < now && (OPEN_STATUSES as readonly string[]).includes(row.status));
}

type TaskInput = { title: string; description?: string | null; deadline: Date | null; assigneeIds: string[] };

function cleanInput(input: TaskInput, now: Date, existingDeadline?: Date | null) {
  const title = input.title.trim().replace(/\s+/g, " ");
  const description = (input.description ?? "").trim();
  if (title.length < 2) throw new DomainError("Даалгаврын нэрийг бичнэ үү.");
  if (title.length > TITLE_MAX) throw new DomainError(`Нэр ${TITLE_MAX} тэмдэгтээс ихгүй байна.`);
  if (description.length > DESCRIPTION_MAX) throw new DomainError(`Тайлбар ${DESCRIPTION_MAX} тэмдэгтээс ихгүй байна.`);
  const changedDeadline = (input.deadline?.getTime() ?? null) !== (existingDeadline?.getTime() ?? null);
  if (input.deadline && changedDeadline && input.deadline.getTime() < now.getTime() - 60_000) throw new DomainError("Дуусах хугацаа өнгөрсөн цаг байж болохгүй.");
  if (input.deadline && input.deadline.getTime() > now.getTime() + 366 * 86400000) throw new DomainError("Дуусах хугацаа нэг жилээс хэтрэхгүй байна.");
  const ids = Array.from(new Set(input.assigneeIds.filter(Boolean)));
  if (!ids.length) throw new DomainError("Хариуцах ажилтныг сонгоно уу.");
  if (ids.length > 50) throw new DomainError("Нэг даалгаварт 50-аас олон ажилтан сонгох боломжгүй.");
  return { title, description: description || null, deadline: input.deadline, ids };
}

/** Every newly selected person must be assignable by this actor (scope + eligibility, see directory.ts). */
async function assertInScope(actor: Actor, ids: string[]) {
  if (!ids.length) return;
  const ok = new Set(await filterEligible(actor, "assign", ids));
  if (ids.some((id) => !ok.has(id))) throw new DomainError("Сонгосон ажилтны заримд нь даалгавар өгөх боломжгүй (эрхгүй, идэвхгүй эсвэл Timely-тэй холбогдоогүй).");
}

const assignedNotice = (rows: { id: string; employeeId: string }[], taskId: string, actorId: string): EnqueueItem[] =>
  rows
    .filter((r) => r.employeeId !== actorId)
    .map((r) => ({ event: "TASK_ASSIGNED", employeeId: r.employeeId, dedupeKey: `TASK_ASSIGNED:${r.id}`, entityType: "TASK", entityId: taskId, createdById: actorId }));

// ------------------------------------------------------------------ manager actions

export async function createTask(actor: Actor, input: TaskInput, now = new Date()) {
  if (!isManager(actor)) throw new DomainError("Даалгавар өгөх эрх танд алга.");
  const v = cleanInput(input, now);
  await assertInScope(actor, v.ids);
  const task = await withUniqueCode("T", (code) =>
    prisma.$transaction(async (tx) => {
      const t = await tx.task.create({ data: { code, title: v.title, description: v.description, deadline: v.deadline, creatorId: actor.id } });
      await tx.taskAssignee.createMany({ data: v.ids.map((employeeId) => ({ taskId: t.id, employeeId, dueAt: v.deadline })) });
      const rows = await tx.taskAssignee.findMany({ where: { taskId: t.id }, select: { id: true, employeeId: true } });
      await tx.taskEvent.create({ data: { taskId: t.id, actorId: actor.id, action: "CREATED", toStatus: "NEW" } });
      await enqueue(tx, assignedNotice(rows, t.id, actor.id));
      await audit(actor.id, "TASK_CREATED", "TASK", t.id, { assignees: v.ids.length }, tx);
      return t;
    }),
  );
  kickDispatcher();
  return task;
}

type TaskWithAssignees = Prisma.TaskGetPayload<{ include: { assignees: true } }>;

export async function canManageTask(actor: Actor, task: TaskWithAssignees): Promise<boolean> {
  if (!isManager(actor)) return false;
  if (task.creatorId === actor.id) return true;
  const scope = await managedEmployeeIds(actor);
  return task.assignees.length > 0 && task.assignees.every((a) => scope.has(a.employeeId));
}

async function loadManaged(actor: Actor, taskId: string) {
  const task = await prisma.task.findUnique({ where: { id: taskId }, include: { assignees: true } });
  if (!task || !(await canManageTask(actor, task))) throw new DomainError("Даалгавар олдсонгүй.");
  return task;
}

export async function updateTask(actor: Actor, taskId: string, input: TaskInput, now = new Date()) {
  const task = await loadManaged(actor, taskId);
  if (task.status !== "ACTIVE") throw new DomainError("Цуцалсан даалгаврыг засах боломжгүй.");
  const v = cleanInput(input, now, task.deadline);
  const current = new Map(task.assignees.filter((a) => a.status !== "CANCELLED").map((a) => [a.employeeId, a]));
  const added = v.ids.filter((id) => !current.has(id));
  const removed = [...current.values()].filter((a) => !v.ids.includes(a.employeeId));
  if (removed.some((a) => a.status === "DONE")) throw new DomainError("Ажлаа дуусгасан ажилтныг хасах боломжгүй.");
  await assertInScope(actor, added);
  const changed: string[] = [];
  if (v.title !== task.title) changed.push("нэр");
  if ((v.description ?? null) !== (task.description ?? null)) changed.push("тайлбар");
  const deadlineChanged = (v.deadline?.getTime() ?? null) !== (task.deadline?.getTime() ?? null);
  if (deadlineChanged) changed.push("хугацаа");
  if (!changed.length && !added.length && !removed.length) return task;

  await prisma.$transaction(async (tx) => {
    const updated = await tx.task.update({ where: { id: task.id }, data: { title: v.title, description: v.description, deadline: v.deadline } });
    if (deadlineChanged) {
      await tx.taskAssignee.updateMany({ where: { taskId: task.id, status: { in: [...OPEN_STATUSES] } }, data: { dueAt: v.deadline } });
    }
    const notices: EnqueueItem[] = [];
    if (changed.length) {
      await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, action: "UPDATED", note: `Өөрчилсөн: ${changed.join(", ")}` } });
      for (const a of current.values()) {
        if (!removed.includes(a) && (OPEN_STATUSES as readonly string[]).includes(a.status) && a.employeeId !== actor.id) {
          notices.push({ event: "TASK_UPDATED", employeeId: a.employeeId, dedupeKey: `TASK_UPDATED:${a.id}:${updated.updatedAt.getTime()}`, entityType: "TASK", entityId: task.id, createdById: actor.id });
        }
      }
    }
    for (const a of removed) {
      await tx.taskAssignee.update({ where: { id: a.id }, data: { status: "CANCELLED" } });
      await tx.taskEvent.create({ data: { taskId: task.id, assigneeId: a.id, actorId: actor.id, action: "UNASSIGNED", fromStatus: a.status, toStatus: "CANCELLED" } });
      if (a.employeeId !== actor.id) notices.push({ event: "TASK_CANCELLED", employeeId: a.employeeId, dedupeKey: `TASK_CANCELLED:${a.id}`, entityType: "TASK", entityId: task.id, createdById: actor.id });
    }
    for (const employeeId of added) {
      const prev = task.assignees.find((a) => a.employeeId === employeeId); // re-adding a cancelled person
      const row = prev
        ? await tx.taskAssignee.update({ where: { id: prev.id }, data: { status: "NEW", dueAt: v.deadline, acceptedAt: null, startedAt: null, completedAt: null, completionNote: null, reviewStatus: null } })
        : await tx.taskAssignee.create({ data: { taskId: task.id, employeeId, dueAt: v.deadline } });
      await tx.taskEvent.create({ data: { taskId: task.id, assigneeId: row.id, actorId: actor.id, action: "ASSIGNED", toStatus: "NEW" } });
      if (employeeId !== actor.id) {
        notices.push({ event: "TASK_ASSIGNED", employeeId, dedupeKey: `TASK_ASSIGNED:${row.id}:${Date.now()}`, entityType: "TASK", entityId: task.id, createdById: actor.id });
      }
    }
    await enqueue(tx, notices);
    await audit(actor.id, "TASK_UPDATED", "TASK", task.id, { changed, added: added.length, removed: removed.length }, tx);
  });
  kickDispatcher();
}

export async function cancelTask(actor: Actor, taskId: string, reason: string | null, now = new Date()) {
  const task = await loadManaged(actor, taskId);
  const note = (reason ?? "").trim().slice(0, NOTE_MAX) || null;
  await prisma.$transaction(async (tx) => {
    const r = await tx.task.updateMany({ where: { id: task.id, status: "ACTIVE" }, data: { status: "CANCELLED", cancelledAt: now, cancelReason: note } });
    if (r.count !== 1) throw new DomainError("Энэ даалгавар аль хэдийн цуцлагдсан байна.");
    const open = task.assignees.filter((a) => (OPEN_STATUSES as readonly string[]).includes(a.status));
    await tx.taskAssignee.updateMany({ where: { id: { in: open.map((a) => a.id) } }, data: { status: "CANCELLED" } });
    await tx.taskEvent.create({ data: { taskId: task.id, actorId: actor.id, action: "CANCELLED", toStatus: "CANCELLED", note } });
    await enqueue(
      tx,
      open
        .filter((a) => a.employeeId !== actor.id)
        .map((a) => ({ event: "TASK_CANCELLED" as const, employeeId: a.employeeId, dedupeKey: `TASK_CANCELLED:${a.id}`, entityType: "TASK", entityId: task.id, createdById: actor.id })),
    );
    await audit(actor.id, "TASK_CANCELLED", "TASK", task.id, { reason: note }, tx);
  });
  kickDispatcher();
}

export async function reviewAssignment(actor: Actor, assigneeId: string, decision: "APPROVE" | "RETURN", note: string | null, now = new Date()) {
  const row = await prisma.taskAssignee.findUnique({ where: { id: assigneeId } });
  if (!row) throw new DomainError("Даалгавар олдсонгүй.");
  const task = await loadManaged(actor, row.taskId);
  if (task.status !== "ACTIVE") throw new DomainError("Цуцалсан даалгавар байна.");
  const cleanNote = (note ?? "").trim().slice(0, NOTE_MAX) || null;
  await prisma.$transaction(async (tx) => {
    const r = await tx.taskAssignee.updateMany({
      where: { id: row.id, status: "DONE", reviewStatus: null },
      data:
        decision === "APPROVE"
          ? { reviewStatus: "APPROVED", reviewedAt: now, reviewedById: actor.id, reviewNote: cleanNote }
          : { status: "IN_PROGRESS", reviewStatus: null, reviewedAt: now, reviewedById: actor.id, reviewNote: cleanNote, completedAt: null },
    });
    if (r.count !== 1) throw new DomainError("Энэ ажлыг аль хэдийн хянасан байна.");
    await tx.taskEvent.create({
      data: { taskId: task.id, assigneeId: row.id, actorId: actor.id, action: decision === "APPROVE" ? "APPROVED" : "RETURNED", fromStatus: "DONE", toStatus: decision === "APPROVE" ? "DONE" : "IN_PROGRESS", note: cleanNote },
    });
    if (decision === "RETURN" && row.employeeId !== actor.id) {
      await enqueue(tx, [{ event: "TASK_RETURNED", employeeId: row.employeeId, dedupeKey: `TASK_RETURNED:${row.id}:${now.getTime()}`, entityType: "TASK", entityId: task.id, createdById: actor.id }]);
    }
    await audit(actor.id, decision === "APPROVE" ? "TASK_APPROVED" : "TASK_RETURNED", "TASK_ASSIGNEE", row.id, undefined, tx);
  });
  kickDispatcher();
}

// ------------------------------------------------------------------ employee actions

export async function changeMyStatus(actor: Actor, assigneeId: string, to: string, note: string | null, now = new Date()) {
  if (!isAssigneeStatus(to)) throw new DomainError("Буруу төлөв.");
  const row = await prisma.taskAssignee.findUnique({ where: { id: assigneeId }, include: { task: true } });
  if (!row || row.employeeId !== actor.id) throw new DomainError("Даалгавар олдсонгүй.");
  if (row.task.status !== "ACTIVE") throw new DomainError("Энэ даалгавар цуцлагдсан байна.");
  const from = row.status as AssigneeStatus;
  if (!EMPLOYEE_TRANSITIONS[from]?.includes(to)) throw new DomainError("Энэ төлөв рүү шилжүүлэх боломжгүй.");
  const cleanNote = (note ?? "").trim().slice(0, NOTE_MAX) || null;
  const data: Prisma.TaskAssigneeUpdateManyMutationInput = { status: to };
  if (to === "ACCEPTED") data.acceptedAt = now;
  if (to === "IN_PROGRESS") {
    data.startedAt = row.startedAt ?? now;
    if (!row.acceptedAt) data.acceptedAt = now;
  }
  if (to === "DONE") {
    data.completedAt = now;
    data.completionNote = cleanNote;
    data.reviewStatus = null;
  }
  const action = to === "ACCEPTED" ? "ACCEPTED" : to === "IN_PROGRESS" ? "STARTED" : "COMPLETED";
  await prisma.$transaction(async (tx) => {
    const r = await tx.taskAssignee.updateMany({ where: { id: row.id, status: from }, data });
    if (r.count !== 1) throw new DomainError("Төлөв өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү.");
    await tx.taskEvent.create({ data: { taskId: row.taskId, assigneeId: row.id, actorId: actor.id, action, fromStatus: from, toStatus: to, note: to === "DONE" ? cleanNote : null } });
    if (to === "DONE" && row.task.creatorId !== actor.id) {
      await enqueue(tx, [{ event: "TASK_REVIEW", employeeId: row.task.creatorId, dedupeKey: `TASK_REVIEW:${row.id}:${now.getTime()}`, entityType: "TASK", entityId: row.taskId, createdById: actor.id }]);
    }
    await audit(actor.id, `TASK_${action}`, "TASK_ASSIGNEE", row.id, undefined, tx);
  });
  kickDispatcher();
}

// ------------------------------------------------------------------ queries

const assigneeInclude = {
  task: { select: { id: true, title: true, status: true, creator: { select: { fullName: true, firstName: true, lastName: true } } } },
} satisfies Prisma.TaskAssigneeInclude;

export type MyAssignment = Prisma.TaskAssigneeGetPayload<{ include: typeof assigneeInclude }>;

export async function myAssignments(actorId: string, filter: "open" | "done" | "cancelled" | "all" = "open") {
  const where: Prisma.TaskAssigneeWhereInput = { employeeId: actorId };
  if (filter === "open") where.status = { in: [...OPEN_STATUSES] };
  if (filter === "done") where.status = "DONE";
  if (filter === "cancelled") where.status = "CANCELLED";
  const rows = await prisma.taskAssignee.findMany({ where, include: assigneeInclude, orderBy: [{ updatedAt: "desc" }], take: 200 });
  return sortAssignments(rows);
}

/** Overdue first, then by due date (no due date last), then newest. */
export function sortAssignments<T extends { status: string; dueAt: Date | null; createdAt: Date }>(rows: T[], now = new Date()): T[] {
  const rank = (r: T) => (isOverdue(r, now) ? 0 : (OPEN_STATUSES as readonly string[]).includes(r.status) ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) || b.createdAt.getTime() - a.createdAt.getTime());
}

const taskListInclude = {
  assignees: { include: { employee: { select: { id: true, fullName: true, firstName: true, lastName: true } } } },
} satisfies Prisma.TaskInclude;
export type ManagedTask = Prisma.TaskGetPayload<{ include: typeof taskListInclude }>;

export async function tasksCreatedBy(actor: Actor, filter: "open" | "review" | "done" | "cancelled" | "all" = "open") {
  if (!isManager(actor)) return [];
  const where: Prisma.TaskWhereInput = { creatorId: actor.id };
  if (filter === "cancelled") where.status = "CANCELLED";
  else if (filter !== "all") where.status = "ACTIVE";
  const tasks = await prisma.task.findMany({ where, include: taskListInclude, orderBy: { createdAt: "desc" }, take: 200 });
  const active = (t: ManagedTask) => t.assignees.filter((a) => a.status !== "CANCELLED");
  if (filter === "open") return tasks.filter((t) => active(t).some((a) => (OPEN_STATUSES as readonly string[]).includes(a.status)));
  if (filter === "review") return tasks.filter((t) => active(t).some((a) => a.status === "DONE" && !a.reviewStatus));
  if (filter === "done") return tasks.filter((t) => active(t).length > 0 && active(t).every((a) => a.status === "DONE"));
  return tasks;
}

export async function taskForViewer(actor: Actor, taskId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      creator: { select: { id: true, fullName: true, firstName: true, lastName: true } },
      assignees: { include: { employee: { select: { id: true, fullName: true, firstName: true, lastName: true, position: true } } }, orderBy: { createdAt: "asc" } },
      events: { include: { actor: { select: { fullName: true, firstName: true, lastName: true } } }, orderBy: { createdAt: "desc" }, take: 50 },
    },
  });
  if (!task) return null;
  const mine = task.assignees.find((a) => a.employeeId === actor.id) ?? null;
  const canManage = await canManageTask(actor, task);
  if (!mine && !canManage) return null;
  // Employees see only their own row and history about it.
  const events = canManage ? task.events : task.events.filter((e) => e.assigneeId === null || e.assigneeId === mine?.id);
  return { task: { ...task, events }, mine, canManage };
}

export async function homeData(actor: Actor, now = new Date()) {
  const startOfWeek = new Date(now.getTime() - 7 * 86400000);
  const [open, doneRecent, counts] = await Promise.all([
    prisma.taskAssignee.findMany({ where: { employeeId: actor.id, status: { in: [...OPEN_STATUSES] }, task: { status: "ACTIVE" } }, include: assigneeInclude, take: 100 }),
    prisma.taskAssignee.count({ where: { employeeId: actor.id, status: "DONE", completedAt: { gte: startOfWeek } } }),
    prisma.taskAssignee.groupBy({ by: ["status"], where: { employeeId: actor.id, status: { in: [...OPEN_STATUSES] }, task: { status: "ACTIVE" } }, _count: true }),
  ]);
  const sorted = sortAssignments(open, now);
  const soon = now.getTime() + 24 * 3600_000;
  const urgent = sorted.filter((a) => isOverdue(a, now) || (a.dueAt && a.dueAt.getTime() <= soon));
  const rest = sorted.filter((a) => !urgent.includes(a));
  const count = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  let review: ManagedTask[] = [];
  let pendingRequests = 0;
  if (isManager(actor)) {
    review = await tasksCreatedBy(actor, "review");
    pendingRequests = await prisma.request.count({ where: { recipientId: actor.id, status: "PENDING" } });
  }
  return {
    urgent,
    rest,
    counts: { new: count("NEW"), accepted: count("ACCEPTED"), inProgress: count("IN_PROGRESS"), doneWeek: doneRecent },
    review,
    pendingRequests,
  };
}
