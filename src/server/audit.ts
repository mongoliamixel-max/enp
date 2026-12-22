import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";

type Db = Prisma.TransactionClient | typeof prisma;

/** Append-only audit trail. Never store secrets or raw API payloads here. */
export async function audit(
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details?: Record<string, unknown>,
  db: Db = prisma,
) {
  await db.auditLog.create({
    data: { actorId, action, entityType, entityId, details: details ? JSON.stringify(details).slice(0, 4000) : null },
  });
}

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}
