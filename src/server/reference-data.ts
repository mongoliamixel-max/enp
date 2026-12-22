import { prisma } from "@/server/db";
import { ROLES, ROLE_LABELS } from "@/lib/constants";

/** Idempotent: makes sure the three roles exist. Never overwrites other data. */
export async function ensureReferenceData() {
  for (const code of ROLES) {
    await prisma.role.upsert({ where: { code }, create: { code, name: ROLE_LABELS[code] }, update: { name: ROLE_LABELS[code] } });
  }
}
