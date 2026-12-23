// Sales channel classification.
//
// Kept separate: department, order-taking representative, representative
// channel, delivery salesperson, customer channel. Channels are NEVER inferred
// from names: only administrator assignments (with effective dates) count.
//
// The effective assignments are resolved onto each order (customerChannelId,
// repChannelId, repDepartmentId) when the order is saved and again whenever an
// assignment changes, so reports are plain SQL aggregations.
//
// Report modes:
//   AUTO           customer channel -> representative channel -> Ангилаагүй (default)
//   CUSTOMER       customer channel -> Ангилаагүй
//   REPRESENTATIVE representative channel -> Ангилаагүй
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";

export const CLASSIFICATION_MODES = ["AUTO", "CUSTOMER", "REPRESENTATIVE"] as const;
export type ClassificationMode = (typeof CLASSIFICATION_MODES)[number];
export const isClassificationMode = (v: string): v is ClassificationMode => (CLASSIFICATION_MODES as readonly string[]).includes(v);

export const MODE_LABELS: Record<ClassificationMode, string> = {
  AUTO: "Харилцагчийн суваг, үгүй бол ХТ-ийн суваг",
  CUSTOMER: "Зөвхөн харилцагчийн суваг",
  REPRESENTATIVE: "Зөвхөн худалдааны төлөөлөгчийн суваг",
};

export type ChannelSource = "CUSTOMER" | "REPRESENTATIVE" | "NONE";
export const SOURCE_LABELS: Record<ChannelSource, string> = { CUSTOMER: "Харилцагчаар", REPRESENTATIVE: "ХТ-өөр", NONE: "Ангилаагүй" };

export const UNCLASSIFIED_CODE = "UNCLASSIFIED";

export type Assignment = { channelId: string | null; departmentId?: string | null; startDate: string; endDate: string | null; createdAt?: Date };

/** The assignment in force on `day` (latest start wins; ties: newest record). */
export function effectiveAssignment<T extends Assignment>(rows: T[], day: string, field: "channelId" | "departmentId" = "channelId"): T | null {
  const hits = rows.filter((a) => a[field] && a.startDate <= day && (!a.endDate || a.endDate >= day));
  hits.sort((a, b) => (a.startDate === b.startDate ? (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) : a.startDate < b.startDate ? 1 : -1));
  return hits[0] ?? null;
}

/** Pure resolution used by tests and by the UI explanation. */
export function resolveChannel(mode: ClassificationMode, customerChannelId: string | null, repChannelId: string | null): { channelId: string | null; source: ChannelSource } {
  if (mode !== "REPRESENTATIVE" && customerChannelId) return { channelId: customerChannelId, source: "CUSTOMER" };
  if (mode !== "CUSTOMER" && repChannelId) return { channelId: repChannelId, source: "REPRESENTATIVE" };
  return { channelId: null, source: "NONE" };
}

export async function unclassifiedChannelId(): Promise<string> {
  const c = await prisma.btgtSalesChannel.findUnique({ where: { code: UNCLASSIFIED_CODE }, select: { id: true } });
  if (c) return c.id;
  const created = await prisma.btgtSalesChannel.upsert({
    where: { code: UNCLASSIFIED_CODE },
    create: { id: "btgt-channel-unclassified", code: UNCLASSIFIED_CODE, name: "Ангилаагүй", sortOrder: 999, isSystem: true },
    update: {},
  });
  return created.id;
}

/** SQL expression (alias o = btgt_orders) for the effective channel id in a mode. */
export function channelExpr(mode: ClassificationMode, unclassifiedId: string): Prisma.Sql {
  if (mode === "CUSTOMER") return Prisma.sql`COALESCE(o.customerChannelId, ${unclassifiedId})`;
  if (mode === "REPRESENTATIVE") return Prisma.sql`COALESCE(o.repChannelId, ${unclassifiedId})`;
  return Prisma.sql`COALESCE(o.customerChannelId, o.repChannelId, ${unclassifiedId})`;
}

/** SQL expression for the classification source in a mode. */
export function sourceExpr(mode: ClassificationMode): Prisma.Sql {
  if (mode === "CUSTOMER") return Prisma.sql`CASE WHEN o.customerChannelId IS NOT NULL THEN 'CUSTOMER' ELSE 'NONE' END`;
  if (mode === "REPRESENTATIVE") return Prisma.sql`CASE WHEN o.repChannelId IS NOT NULL THEN 'REPRESENTATIVE' ELSE 'NONE' END`;
  return Prisma.sql`CASE WHEN o.customerChannelId IS NOT NULL THEN 'CUSTOMER' WHEN o.repChannelId IS NOT NULL THEN 'REPRESENTATIVE' ELSE 'NONE' END`;
}

/**
 * Recompute the resolved classification of orders (all, or those of one
 * customer / representative / a list of orders). Plain MySQL/MariaDB SQL.
 */
export async function reclassifyOrders(scope: { customerId?: string; btgtEmployeeId?: string; orderIds?: string[] } = {}): Promise<number> {
  let where = Prisma.sql`1 = 1`;
  if (scope.customerId) where = Prisma.sql`o.customerId = ${scope.customerId}`;
  else if (scope.btgtEmployeeId) where = Prisma.sql`o.orderTakerId = ${scope.btgtEmployeeId}`;
  else if (scope.orderIds) {
    if (!scope.orderIds.length) return 0;
    where = Prisma.sql`o.id IN (${Prisma.join(scope.orderIds)})`;
  }
  return prisma.$executeRaw`
    UPDATE btgt_orders o SET
      o.customerChannelId = (
        SELECT a.channelId FROM btgt_customer_assignments a
        WHERE a.customerId = o.customerId AND a.startDate <= o.orderDate AND (a.endDate IS NULL OR a.endDate >= o.orderDate)
        ORDER BY a.startDate DESC, a.createdAt DESC LIMIT 1),
      o.repChannelId = (
        SELECT a.channelId FROM btgt_employee_assignments a
        WHERE a.btgtEmployeeId = o.orderTakerId AND a.channelId IS NOT NULL AND a.startDate <= o.orderDate AND (a.endDate IS NULL OR a.endDate >= o.orderDate)
        ORDER BY a.startDate DESC, a.createdAt DESC LIMIT 1),
      o.repDepartmentId = (
        SELECT a.departmentId FROM btgt_employee_assignments a
        WHERE a.btgtEmployeeId = o.orderTakerId AND a.departmentId IS NOT NULL AND a.startDate <= o.orderDate AND (a.endDate IS NULL OR a.endDate >= o.orderDate)
        ORDER BY a.startDate DESC, a.createdAt DESC LIMIT 1)
    WHERE ${where}`;
}
