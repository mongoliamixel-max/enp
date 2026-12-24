// Who the current user is and what they may touch. Every server action and
// page uses these checks; hiding buttons in the UI is never the only guard.
import { prisma } from "@/server/db";
import { isRoleCode, type RoleCode } from "@/lib/constants";

export type Actor = {
  id: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  roles: RoleCode[];
  departmentId: string | null;
  /** Set by an administrative password reset: only the password page is usable until changed. */
  mustChangePassword?: boolean;
};

export class AccessError extends Error {
  constructor(message = "Энэ үйлдлийг хийх эрх танд алга.") {
    super(message);
  }
}

/** Active, not deactivated, activated (has a password) employees only. */
export async function loadActor(employeeId: string): Promise<Actor | null> {
  const e = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: { roles: { include: { role: true } } },
  });
  if (!e || !e.isActive || e.employmentStatus !== "ACTIVE" || !e.passwordHash) return null;
  return {
    id: e.id,
    fullName: e.fullName,
    firstName: e.firstName,
    lastName: e.lastName,
    departmentId: e.departmentId,
    roles: e.roles.map((r) => r.role.code).filter(isRoleCode),
    mustChangePassword: e.mustChangePassword,
  };
}

export const isManager = (a: Pick<Actor, "roles">) => a.roles.includes("MANAGER");
export const isAdmin = (a: Pick<Actor, "roles">) => a.roles.includes("SYSTEM_ADMIN");

/**
 * Employees a manager may assign work to and decide requests for: active
 * employees in the manager's scoped departments, their direct reports, and
 * themselves. Non-managers get an empty set.
 */
export async function managedEmployeeIds(actor: Actor): Promise<Set<string>> {
  if (!isManager(actor)) return new Set();
  const scopes = await prisma.managerScope.findMany({ where: { employeeId: actor.id }, select: { departmentId: true } });
  const rows = await prisma.employee.findMany({
    where: {
      isActive: true,
      employmentStatus: "ACTIVE",
      OR: [{ departmentId: { in: scopes.map((s) => s.departmentId) } }, { managerId: actor.id }, { id: actor.id }],
    },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

export async function assignableEmployees(actor: Actor) {
  const ids = await managedEmployeeIds(actor);
  if (!ids.size) return [];
  return prisma.employee.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, fullName: true, firstName: true, lastName: true, position: true, department: { select: { name: true } } },
    orderBy: [{ department: { name: "asc" } }, { fullName: "asc" }],
  });
}
