// Work-related requests (deadline extension, task change, work issue) and
// manager decisions. Attendance/leave requests stay in Timely.
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { isManager, managedEmployeeIds, type Actor } from "@/server/access";
import { enqueue, kickDispatcher } from "@/server/notifications/outbox";
import { DomainError, withUniqueCode } from "@/server/tasks";
import { DESCRIPTION_MAX, NOTE_MAX, OPEN_STATUSES, isRequestType, type RequestType } from "@/lib/constants";

type CreateInput = { type: string; assigneeId?: string | null; body: string; requestedDueAt?: Date | null };

async function isActiveManager(id: string) {
  const e = await prisma.employee.findUnique({ where: { id }, include: { roles: { include: { role: true } } } });
  return Boolean(e && e.isActive && e.employmentStatus === "ACTIVE" && e.passwordHash && e.roles.some((r) => r.role.code === "MANAGER"));
}

/** The manager who decides: the task's creator, else the direct manager, else a manager whose scope covers the department. */
export async function resolveApprover(actor: Actor, taskCreatorId: string | null): Promise<string | null> {
  if (taskCreatorId && taskCreatorId !== actor.id && (await isActiveManager(taskCreatorId))) return taskCreatorId;
  const me = await prisma.employee.findUnique({ where: { id: actor.id }, select: { managerId: true, departmentId: true } });
  if (me?.managerId && me.managerId !== actor.id && (await isActiveManager(me.managerId))) return me.managerId;
  if (me?.departmentId) {
    const scoped = await prisma.managerScope.findMany({
      where: { departmentId: me.departmentId, employeeId: { not: actor.id } },
      include: { employee: { include: { roles: { include: { role: true } } } } },
      orderBy: { createdAt: "asc" },
    });
    const m = scoped.find((s) => s.employee.isActive && s.employee.employmentStatus === "ACTIVE" && s.employee.passwordHash && s.employee.roles.some((r) => r.role.code === "MANAGER"));
    if (m) return m.employeeId;
  }
  return null;
}

export async function createRequest(actor: Actor, input: CreateInput, now = new Date()) {
  if (!isRequestType(input.type)) throw new DomainError("Хүсэлтийн төрлийг сонгоно уу.");
  const type: RequestType = input.type;
  const body = input.body.trim();
  if (body.length < 3) throw new DomainError("Хүсэлтийн тайлбарыг бичнэ үү.");
  if (body.length > DESCRIPTION_MAX) throw new DomainError(`Тайлбар ${DESCRIPTION_MAX} тэмдэгтээс ихгүй байна.`);

  let row: Prisma.TaskAssigneeGetPayload<{ include: { task: true } }> | null = null;
  if (input.assigneeId) {
    row = await prisma.taskAssignee.findUnique({ where: { id: input.assigneeId }, include: { task: true } });
    if (!row || row.employeeId !== actor.id) throw new DomainError("Ажил олдсонгүй.");
    if (row.task.status !== "ACTIVE" || row.status === "CANCELLED") throw new DomainError("Цуцлагдсан ажилд хүсэлт гаргах боломжгүй.");
  }
  if ((type === "EXTEND_DEADLINE" || type === "CHANGE_TASK") && !row) throw new DomainError("Аль ажлын тухай болохыг сонгоно уу.");
  let requestedDueAt: Date | null = null;
  if (type === "EXTEND_DEADLINE") {
    if (!(OPEN_STATUSES as readonly string[]).includes(row!.status)) throw new DomainError("Дууссан ажлын хугацааг сунгах шаардлагагүй.");
    requestedDueAt = input.requestedDueAt ?? null;
    if (!requestedDueAt) throw new DomainError("Шинэ дуусах хугацааг сонгоно уу.");
    if (requestedDueAt <= now) throw new DomainError("Шинэ хугацаа ирээдүйн цаг байх ёстой.");
    if (row!.dueAt && requestedDueAt <= row!.dueAt) throw new DomainError("Шинэ хугацаа одоогийн хугацаанаас хойш байх ёстой.");
  }
  if (row) {
    const dup = await prisma.request.findFirst({ where: { requesterId: actor.id, assigneeId: row.id, type, status: "PENDING" } });
    if (dup) throw new DomainError("Энэ ажлын талаар ижил хүсэлт хүлээгдэж байна.");
  }
  const recipientId = await resolveApprover(actor, row?.task.creatorId ?? null);
  if (!recipientId) throw new DomainError("Танд хүсэлт хүлээн авах менежер тохируулагдаагүй байна. Системийн админд хандана уу.");

  const request = await withUniqueCode("R", (code) =>
    prisma.$transaction(async (tx) => {
      const r = await tx.request.create({
        data: { code, type, body, requesterId: actor.id, recipientId, taskId: row?.taskId ?? null, assigneeId: row?.id ?? null, requestedDueAt },
      });
      await enqueue(tx, [{ event: "REQUEST_NEW", employeeId: recipientId, dedupeKey: `REQUEST_NEW:${r.id}`, entityType: "REQUEST", entityId: r.id, createdById: actor.id }]);
      await audit(actor.id, "REQUEST_CREATED", "REQUEST", r.id, { type }, tx);
      return r;
    }),
  );
  kickDispatcher();
  return request;
}

export async function canDecide(actor: Actor, req: { recipientId: string; requesterId: string; task: { creatorId: string } | null }) {
  if (!isManager(actor) || req.recipientId !== actor.id) return false;
  if (req.task?.creatorId === actor.id) return true;
  return (await managedEmployeeIds(actor)).has(req.requesterId);
}

export async function decideRequest(actor: Actor, requestId: string, decision: "APPROVE" | "REJECT", note: string | null, now = new Date()) {
  const req = await prisma.request.findUnique({ where: { id: requestId }, include: { task: true, assignee: true } });
  if (!req || !(await canDecide(actor, req))) throw new DomainError("Хүсэлт олдсонгүй.");
  const cleanNote = (note ?? "").trim().slice(0, NOTE_MAX) || null;
  const status = decision === "APPROVE" ? "APPROVED" : "REJECTED";
  await prisma.$transaction(async (tx) => {
    // Conditional update: a second click / second manager cannot decide twice.
    const r = await tx.request.updateMany({
      where: { id: req.id, status: "PENDING" },
      data: { status, decidedAt: now, decidedById: actor.id, decisionNote: cleanNote },
    });
    if (r.count !== 1) throw new DomainError("Энэ хүсэлтийг аль хэдийн шийдвэрлэсэн байна.");
    if (decision === "APPROVE" && req.type === "EXTEND_DEADLINE" && req.assignee && req.requestedDueAt && req.task?.status === "ACTIVE") {
      if ((OPEN_STATUSES as readonly string[]).includes(req.assignee.status)) {
        await tx.taskAssignee.update({ where: { id: req.assignee.id }, data: { dueAt: req.requestedDueAt } });
        await tx.taskEvent.create({ data: { taskId: req.task.id, assigneeId: req.assignee.id, actorId: actor.id, action: "EXTENDED", note: cleanNote } });
      }
    }
    if (decision === "APPROVE" && req.type === "CHANGE_TASK" && req.task) {
      await tx.taskEvent.create({ data: { taskId: req.task.id, assigneeId: req.assigneeId, actorId: actor.id, action: "CHANGE_APPROVED", note: cleanNote } });
    }
    await enqueue(tx, [
      {
        event: decision === "APPROVE" ? "REQUEST_APPROVED" : "REQUEST_REJECTED",
        employeeId: req.requesterId,
        dedupeKey: `REQUEST_DECIDED:${req.id}`,
        entityType: "REQUEST",
        entityId: req.id,
        createdById: actor.id,
      },
    ]);
    await audit(actor.id, decision === "APPROVE" ? "REQUEST_APPROVED" : "REQUEST_REJECTED", "REQUEST", req.id, { type: req.type }, tx);
  });
  kickDispatcher();
}

export async function cancelRequest(actor: Actor, requestId: string, now = new Date()) {
  const r = await prisma.request.updateMany({ where: { id: requestId, requesterId: actor.id, status: "PENDING" }, data: { status: "CANCELLED", decidedAt: now } });
  if (r.count !== 1) throw new DomainError("Хүсэлтийг цуцлах боломжгүй.");
  await audit(actor.id, "REQUEST_CANCELLED", "REQUEST", requestId);
}

const requestInclude = {
  requester: { select: { fullName: true, firstName: true, lastName: true, position: true } },
  recipient: { select: { fullName: true, firstName: true, lastName: true } },
  task: { select: { id: true, title: true, creatorId: true } },
  assignee: { select: { dueAt: true } },
} satisfies Prisma.RequestInclude;
export type RequestView = Prisma.RequestGetPayload<{ include: typeof requestInclude }>;

export async function requestsToDecide(actor: Actor, filter: "pending" | "decided" = "pending") {
  if (!isManager(actor)) return [];
  return prisma.request.findMany({
    where: { recipientId: actor.id, status: filter === "pending" ? "PENDING" : { in: ["APPROVED", "REJECTED"] } },
    include: requestInclude,
    orderBy: { createdAt: filter === "pending" ? "asc" : "desc" },
    take: 100,
  });
}

export async function myRequests(actor: Actor) {
  return prisma.request.findMany({ where: { requesterId: actor.id }, include: requestInclude, orderBy: { createdAt: "desc" }, take: 100 });
}
