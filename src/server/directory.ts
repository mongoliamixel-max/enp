// Who may be SELECTED in the employee pickers (task assignment, notification
// recipients, manager assignment, automation recipients). These rules are
// enforced here on the server — both when the list is built and again when a
// form is submitted. Hiding people in the browser is never the only guard.
//
// Always excluded: application access closed, not employed (Timely), seeded
// test/demo accounts (unless SHOW_TEST_ACCOUNTS=true outside production) and,
// while "employees.requireTimely" is on, employees not linked to Timely.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { showTestAccounts } from "@/server/env";
import { getSettings } from "@/server/settings";
import { isAdmin, managedEmployeeIds, type Actor } from "@/server/access";
import { isMock } from "@/server/timely/service";

export type PickerPurpose = "assign" | "notify" | "manager" | "automation" | "push";

export type { SearchPerson as PickerPerson } from "@/lib/employee-search";
import type { SearchPerson as PickerPerson } from "@/lib/employee-search";

async function baseWhere(): Promise<Prisma.EmployeeWhereInput> {
  const s = await getSettings();
  const where: Prisma.EmployeeWhereInput = { isActive: true, employmentStatus: "ACTIVE", accessSuspended: false };
  // Mock mode (no Timely key): the clearly labelled mock employees are the only Timely data.
  if (!showTestAccounts() && !isMock()) {
    where.isTestParticipant = false;
    where.dataSource = { notIn: ["MOCK", "TEST"] };
  }
  if (s["employees.requireTimely"] !== "false") where.timelyEmployeeId = { not: null };
  return where;
}

/** The server-side filter for a purpose and actor. Returns null when the actor may not use it at all. */
export async function eligibleWhere(actor: Actor, purpose: PickerPurpose): Promise<Prisma.EmployeeWhereInput | null> {
  const where = await baseWhere();
  switch (purpose) {
    case "assign": {
      const scope = await managedEmployeeIds(actor); // empty for non-managers
      if (!scope.size) return null;
      return { ...where, assignable: true, id: { in: [...scope] } };
    }
    case "notify":
    case "automation":
      if (!isAdmin(actor)) return null;
      return { ...where, notificationsEnabled: true };
    case "push": {
      // Web Push / in-app inbox: Mixel itself delivers, so a Timely link is not required.
      if (!isAdmin(actor)) return null;
      const { timelyEmployeeId: _t, ...rest } = where;
      void _t;
      return { ...rest, notificationsEnabled: true };
    }
    case "manager": {
      if (!isAdmin(actor)) return null;
      // Managers are application users: Timely link is not required, test accounts still hidden.
      const { timelyEmployeeId: _ignored, ...rest } = where;
      void _ignored;
      return { ...rest, roles: { some: { role: { code: "MANAGER" } } } };
    }
  }
}

export async function pickerPeople(actor: Actor, purpose: PickerPurpose): Promise<PickerPerson[]> {
  const where = await eligibleWhere(actor, purpose);
  if (!where) return [];
  const rows = await prisma.employee.findMany({
    where,
    select: { id: true, fullName: true, phone: purpose === "notify" || purpose === "push", position: true, departmentId: true, department: { select: { name: true } } },
    orderBy: [{ fullName: "asc" }],
    take: 2000,
  });
  return rows.map((r) => ({ id: r.id, name: r.fullName, ...(purpose === "notify" || purpose === "push" ? { phone: r.phone } : {}), department: r.department?.name ?? null, departmentId: r.departmentId, position: r.position }));
}

/** Keep only the ids the actor may select for this purpose (used on every submit). */
export async function filterEligible(actor: Actor, purpose: PickerPurpose, ids: string[]): Promise<string[]> {
  const unique = Array.from(new Set(ids.filter((x) => typeof x === "string" && x.length > 0 && x.length <= 64)));
  if (!unique.length) return [];
  const where = await eligibleWhere(actor, purpose);
  if (!where) return [];
  const rows = await prisma.employee.findMany({ where: { AND: [where, { id: { in: unique } }] }, select: { id: true } });
  const ok = new Set(rows.map((r) => r.id));
  return unique.filter((id) => ok.has(id));
}

/** Departments that appear in a picker list (for its department filter). */
export function departmentsOf(people: PickerPerson[]): { id: string; name: string }[] {
  const map = new Map<string, string>();
  for (const p of people) if (p.departmentId && p.department) map.set(p.departmentId, p.department);
  return [...map].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "mn"));
}
