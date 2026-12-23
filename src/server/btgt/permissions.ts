// BTGT sales permissions. The application authorises by ROLE (SYSTEM_ADMIN,
// MANAGER, EMPLOYEE); there is no per-permission table. These named
// permissions map onto roles in ONE place, so they can be widened later
// (e.g. btgt.view for managers) without touching every caller. Every server
// action, page and route handler checks them on the server.
import { audit } from "@/server/audit";
import { AccessError, isAdmin, type Actor } from "@/server/access";
import { getUser, guardMutation, requireUser } from "@/server/auth";

export const BTGT_PERMISSIONS = ["btgt.view", "btgt.sync", "btgt.export", "btgt.manage"] as const;
export type BtgtPermission = (typeof BTGT_PERMISSIONS)[number];

const ROLE_MAP: Record<BtgtPermission, (a: Pick<Actor, "roles">) => boolean> = {
  "btgt.view": isAdmin,
  "btgt.sync": isAdmin,
  "btgt.export": isAdmin,
  "btgt.manage": isAdmin,
};

export function btgtCan(actor: Pick<Actor, "roles"> | null | undefined, perm: BtgtPermission): boolean {
  return Boolean(actor && ROLE_MAP[perm](actor));
}

/** For server actions: signed-in user with the permission (mutations also pass guardMutation). */
export async function requireBtgt(perm: BtgtPermission, mutation = true): Promise<Actor> {
  const u = await requireUser();
  if (!btgtCan(u, perm)) {
    await audit(u.id, "ACCESS_DENIED", "PERMISSION", perm);
    throw new AccessError();
  }
  if (mutation) guardMutation(u);
  return u;
}

/** For route handlers: null when signed out, "denied" without the permission. */
export async function routeActor(perm: BtgtPermission): Promise<Actor | null | "denied"> {
  const u = await getUser();
  if (!u) return null;
  if (!btgtCan(u, perm)) {
    await audit(u.id, "ACCESS_DENIED", "PERMISSION", perm);
    return "denied";
  }
  return u;
}
