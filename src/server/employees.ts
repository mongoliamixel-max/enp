// Employee access management (SYSTEM_ADMIN only — callers check the role).
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { revokeCodes } from "@/server/activation";
import { cancelPendingNotifications } from "@/server/notifications/outbox";
import { isRoleCode, type RoleCode } from "@/lib/constants";
import { DomainError } from "@/server/tasks";

/**
 * Revoke access immediately: sessions invalidated, codes revoked, pending
 * notifications cancelled. Tasks, requests and audit history are preserved.
 */
export async function deactivateEmployee(id: string, actorId: string | null, reason: string, status: "SUSPENDED" | "TERMINATED" = "TERMINATED") {
  const emp = await prisma.employee.findUnique({ where: { id } });
  if (!emp) throw new DomainError("Ажилтан олдсонгүй.");
  if (actorId === id) throw new DomainError("Өөрийнхөө хандалтыг хаах боломжгүй.");
  await prisma.$transaction(async (tx) => {
    await tx.employee.update({
      where: { id },
      data: {
        isActive: false,
        // A manual suspension keeps the person employed but is "sticky": the
        // Timely sync never lifts it. Termination (manual or confirmed by sync)
        // ends employment.
        employmentStatus: status,
        accessSuspended: status === "SUSPENDED" && actorId !== null,
        deactivatedAt: new Date(),
        deactivationReason: reason.slice(0, 200),
      },
    });
    await tx.session.deleteMany({ where: { employeeId: id } });
    // Access terminated: no more push notifications to any of their devices.
    await tx.pushSubscription.updateMany({ where: { employeeId: id, isActive: true }, data: { isActive: false, revokedAt: new Date(), revokeReason: "DEACTIVATED" } });
  });
  await revokeCodes(id, "DEACTIVATED");
  const cancelled = await cancelPendingNotifications(id, "Ажилтны хандалт хаагдсан");
  await audit(actorId, "EMPLOYEE_DEACTIVATED", "EMPLOYEE", id, { reason, status, cancelledNotifications: cancelled });
}

export async function reactivateEmployee(id: string, actorId: string) {
  await prisma.employee.update({ where: { id }, data: { isActive: true, accessSuspended: false, employmentStatus: "ACTIVE", deactivatedAt: null, deactivationReason: null, timelyMissingCount: 0 } });
  await audit(actorId, "EMPLOYEE_REACTIVATED", "EMPLOYEE", id);
}

/** Replace roles. EMPLOYEE is always kept. An admin cannot remove their own SYSTEM_ADMIN role. */
export async function setRoles(id: string, actorId: string, requested: string[]) {
  const roles = new Set<RoleCode>(["EMPLOYEE", ...requested.filter(isRoleCode)]);
  if (id === actorId && !roles.has("SYSTEM_ADMIN")) throw new DomainError("Өөрийнхөө системийн админ эрхийг хасах боломжгүй.");
  const all = await prisma.role.findMany();
  const before = await prisma.employeeRole.findMany({ where: { employeeId: id }, include: { role: true } });
  await prisma.$transaction([
    prisma.employeeRole.deleteMany({ where: { employeeId: id } }),
    ...all.filter((r) => roles.has(r.code as RoleCode)).map((r) => prisma.employeeRole.create({ data: { employeeId: id, roleId: r.id } })),
  ]);
  // A new manager starts with their own department as scope.
  if (roles.has("MANAGER") && !before.some((b) => b.role.code === "MANAGER")) {
    const e = await prisma.employee.findUnique({ where: { id } });
    if (e?.departmentId) await prisma.managerScope.upsert({ where: { employeeId_departmentId: { employeeId: id, departmentId: e.departmentId } }, create: { employeeId: id, departmentId: e.departmentId }, update: {} });
  }
  if (!roles.has("MANAGER")) await prisma.managerScope.deleteMany({ where: { employeeId: id } });
  await audit(actorId, "ROLES_CHANGED", "EMPLOYEE", id, { from: before.map((b) => b.role.code), to: [...roles] });
}

export async function setManagerScope(id: string, actorId: string, departmentIds: string[]) {
  const valid = (await prisma.department.findMany({ where: { id: { in: departmentIds } }, select: { id: true } })).map((d) => d.id);
  await prisma.$transaction([
    prisma.managerScope.deleteMany({ where: { employeeId: id } }),
    ...valid.map((departmentId) => prisma.managerScope.create({ data: { employeeId: id, departmentId } })),
  ]);
  await audit(actorId, "MANAGER_SCOPE_CHANGED", "EMPLOYEE", id, { departments: valid.length });
}

export async function setDirectManager(id: string, actorId: string, managerId: string | null) {
  if (managerId === id) throw new DomainError("Ажилтан өөрөө өөрийн удирдлага байж болохгүй.");
  if (managerId) {
    const m = await prisma.employee.findUnique({ where: { id: managerId } });
    if (!m) throw new DomainError("Удирдлага олдсонгүй.");
  }
  await prisma.employee.update({ where: { id }, data: { managerId } });
  await audit(actorId, "DIRECT_MANAGER_CHANGED", "EMPLOYEE", id);
}

/** Administrator switches that are independent of Timely data. */
export async function setEmployeeFlags(id: string, actorId: string, flags: { assignable: boolean; notificationsEnabled: boolean }) {
  const before = await prisma.employee.findUnique({ where: { id }, select: { assignable: true, notificationsEnabled: true } });
  if (!before) throw new DomainError("Ажилтан олдсонгүй.");
  await prisma.employee.update({ where: { id }, data: flags });
  if (before.notificationsEnabled && !flags.notificationsEnabled) await cancelPendingNotifications(id, "Мэдэгдэл хүлээн авахгүй болгосон");
  await audit(actorId, "EMPLOYEE_FLAGS_CHANGED", "EMPLOYEE", id, { from: before, to: flags });
}
