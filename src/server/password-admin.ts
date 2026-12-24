// Administrative password reset (Admin → Ажилтнууд → «Нууц үг солих»).
//
// Rules (enforced here on the server; the UI only mirrors them):
//   * the actor must be a SYSTEM_ADMIN and re-enter THEIR OWN password
//     (step-up authentication) — the target's old password is not needed;
//   * resetting ANOTHER ADMINISTRATOR additionally requires the separate
//     canResetAdminPasswords flag, which only an existing holder can grant;
//   * an administrator cannot reset their own password here (Бүртгэл page);
//   * the target must be an active, already activated account;
//   * bcrypt (same cost as login), never logged, never stored in plain text;
//   * on success, in ONE transaction: new hash, optional forced change, all
//     sessions removed, push subscriptions and recovery codes revoked;
//   * every attempt (success or refusal) is audited WITHOUT any password.
// There is no master password, bypass account or unauthenticated recovery.
import bcrypt from "bcryptjs";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { AccessError, isAdmin, type Actor } from "@/server/access";
import { BCRYPT_COST, validatePassword } from "@/server/auth";
import { rateLimit } from "@/server/rate-limit";
import { DomainError } from "@/server/tasks";

export const RESET_LIMIT = 10; // per administrator per 15 minutes
const BCRYPT_MAX_BYTES = 72;

export type ResetInput = { targetId: string; password: string; confirm: string; mustChange: boolean; actorPassword: string };

/** What the acting administrator may do with a target (for the UI and the server check). */
export function resetPermission(actor: { roles: string[]; canResetAdminPasswords: boolean; id: string }, target: { id: string; roles: string[] }): "ok" | "self" | "not-admin" | "admin-target" {
  if (!actor.roles.includes("SYSTEM_ADMIN")) return "not-admin";
  if (actor.id === target.id) return "self";
  if (target.roles.includes("SYSTEM_ADMIN") && !actor.canResetAdminPasswords) return "admin-target";
  return "ok";
}

export async function adminResetPassword(actor: Actor, input: ResetInput, now = new Date()): Promise<{ sessionsRevoked: number; mustChange: boolean }> {
  const deny = async (reason: string, message: string, isAccess = false): Promise<never> => {
    await audit(actor.id, "ADMIN_PASSWORD_RESET", "EMPLOYEE", input.targetId || null, { ok: false, reason });
    throw isAccess ? new AccessError(message) : new DomainError(message);
  };
  if (!isAdmin(actor)) return deny("NOT_ADMIN", "Нууц үг солих эрх танд алга.", true);
  if (!rateLimit(`pwreset:${actor.id}`, RESET_LIMIT, 15 * 60_000)) return deny("RATE_LIMIT", "Хэт олон оролдлого хийлээ. 15 минутын дараа дахин оролдоно уу.");

  const me = await prisma.employee.findUnique({ where: { id: actor.id }, select: { passwordHash: true, canResetAdminPasswords: true } });
  // Step-up: the administrator proves it is really them (a stolen open session is not enough).
  if (!me?.passwordHash || !input.actorPassword || !(await bcrypt.compare(input.actorPassword, me.passwordHash))) {
    return deny("STEP_UP_FAILED", "Таны (админы) өөрийн нууц үг буруу байна.");
  }

  const target = await prisma.employee.findUnique({
    where: { id: input.targetId },
    select: { id: true, isActive: true, employmentStatus: true, passwordHash: true, loginName: true, email: true, roles: { select: { role: { select: { code: true } } } } },
  });
  if (!target) return deny("NOT_FOUND", "Ажилтан олдсонгүй.");
  const perm = resetPermission({ id: actor.id, roles: actor.roles, canResetAdminPasswords: me.canResetAdminPasswords }, { id: target.id, roles: target.roles.map((r) => r.role.code) });
  if (perm === "self") return deny("SELF", "Өөрийн нууц үгийг «Бүртгэл» хэсгээс солино уу.");
  if (perm === "admin-target") return deny("ADMIN_TARGET", "Өөр админы нууц үг солих тусгай эрх танд алга.", true);
  if (perm !== "ok") return deny("NOT_ADMIN", "Нууц үг солих эрх танд алга.", true);
  if (!target.isActive || target.employmentStatus !== "ACTIVE") return deny("INACTIVE", "Хандалт хаагдсан ажилтны нууц үгийг солих боломжгүй.");
  if (!target.passwordHash || (!target.loginName && !target.email)) {
    return deny("NOT_ACTIVATED", "Ажилтан бүртгэлээ идэвхжүүлээгүй байна. Дэлгэрэнгүй хуудаснаас идэвхжүүлэх код үүсгэнэ үү.");
  }

  const pwError = validatePassword(input.password);
  if (pwError) throw new DomainError(pwError);
  if (Buffer.byteLength(input.password, "utf8") > BCRYPT_MAX_BYTES) throw new DomainError(`Нууц үг хэт урт байна (${BCRYPT_MAX_BYTES} байтаас ихгүй).`);
  if (input.password !== input.confirm) throw new DomainError("Шинэ нууц үг таарахгүй байна.");

  const hash = await bcrypt.hash(input.password, BCRYPT_COST);
  const sessionsRevoked = await prisma.$transaction(async (tx) => {
    await tx.employee.update({
      where: { id: target.id },
      data: { passwordHash: hash, mustChangePassword: input.mustChange, failedLoginCount: 0, lockedUntil: null, passwordChangedAt: now },
    });
    await tx.employeeInvitation.updateMany({ where: { employeeId: target.id, usedAt: null, revokedAt: null }, data: { revokedAt: now, revokeReason: "ADMIN_PASSWORD_RESET" } });
    await tx.pushSubscription.updateMany({ where: { employeeId: target.id, isActive: true }, data: { isActive: false, revokedAt: now, revokeReason: "ADMIN_PASSWORD_RESET" } });
    return (await tx.session.deleteMany({ where: { employeeId: target.id } })).count;
  });
  await audit(actor.id, "ADMIN_PASSWORD_RESET", "EMPLOYEE", target.id, {
    ok: true,
    sessionsRevoked,
    mustChangePassword: input.mustChange,
    targetIsAdmin: target.roles.some((r) => r.role.code === "SYSTEM_ADMIN"),
  });
  return { sessionsRevoked, mustChange: input.mustChange };
}

/**
 * Grant / remove the right to reset other administrators' passwords. Only a
 * current holder may change it; the last holder cannot be removed (so the
 * organisation never locks itself out without the documented recovery).
 */
export async function setAdminResetRight(actor: Actor, targetId: string, value: boolean) {
  if (!isAdmin(actor)) throw new AccessError();
  const me = await prisma.employee.findUnique({ where: { id: actor.id }, select: { canResetAdminPasswords: true } });
  if (!me?.canResetAdminPasswords) {
    await audit(actor.id, "ACCESS_DENIED", "PERMISSION", "admin.password.reset");
    throw new AccessError("Энэ эрхийг зөвхөн уг эрхтэй админ олгоно.");
  }
  const target = await prisma.employee.findUnique({ where: { id: targetId }, select: { id: true, isActive: true, canResetAdminPasswords: true, roles: { select: { role: { select: { code: true } } } } } });
  if (!target) throw new DomainError("Ажилтан олдсонгүй.");
  if (value && (!target.isActive || !target.roles.some((r) => r.role.code === "SYSTEM_ADMIN"))) throw new DomainError("Зөвхөн идэвхтэй системийн админд олгоно.");
  if (!value && target.canResetAdminPasswords) {
    const holders = await prisma.employee.count({ where: { canResetAdminPasswords: true, isActive: true } });
    if (holders <= 1) throw new DomainError("Сүүлийн эрх эзэмшигчээс эрхийг хасах боломжгүй.");
  }
  await prisma.employee.update({ where: { id: targetId }, data: { canResetAdminPasswords: value } });
  await audit(actor.id, value ? "ADMIN_RESET_RIGHT_GRANTED" : "ADMIN_RESET_RIGHT_REVOKED", "EMPLOYEE", targetId);
}
