// Employee authentication: DB-backed opaque sessions in an httpOnly cookie.
// Login needs a login name (or e-mail) AND a password set through a
// single-use activation code. A name, phone number or Timely ID alone never
// signs anyone in.
import crypto from "crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { AccessError, isAdmin, isManager, loadActor, type Actor } from "@/server/access";
import { rateLimit } from "@/server/rate-limit";
import { isProduction } from "@/server/env";
import { revokeSubscriptions } from "@/server/push/webpush";
import { safeAppPath } from "@/lib/notify-links";

/** Request path set by middleware (an incoming header of the same name is always overwritten). */
export const PATH_HEADER = "x-mixel-path";
/** The only page usable while mustChangePassword is set (plus signing out). */
export const PASSWORD_CHANGE_PATH = "/account/password";

export const SESSION_COOKIE = "mixel_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // absolute
const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000; // idle
const TOUCH_EVERY_MS = 5 * 60 * 1000;
const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60 * 1000;
export const BCRYPT_COST = 12;
export const PASSWORD_MIN = 8;

const sha256 = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] || h.get("x-real-ip") || "local").trim().slice(0, 64);
}

export function normalizeLogin(v: string): string {
  const s = v.trim().toLowerCase();
  // A phone number typed with spaces/dashes/+976 becomes its 8 digits.
  if (/^[+\d\s()-]+$/.test(s)) {
    const d = s.replace(/\D/g, "");
    return d.length > 8 ? d.slice(-8) : d;
  }
  return s;
}

export function validatePassword(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Нууц үг дор хаяж ${PASSWORD_MIN} тэмдэгт байна.`;
  if (pw.length > 128) return "Нууц үг хэт урт байна.";
  if (/^\d+$/.test(pw)) return "Нууц үг зөвхөн тооноос бүрдэж болохгүй.";
  return null;
}

const GENERIC_FAIL = "Нэвтрэх нэр эсвэл нууц үг буруу байна.";

let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= bcrypt.hash(crypto.randomBytes(16).toString("hex"), BCRYPT_COST));

export async function verifyLogin(
  identifier: string,
  password: string,
  ip: string,
): Promise<{ ok: true; employeeId: string } | { ok: false; message: string }> {
  const login = normalizeLogin(identifier);
  if (!login || !password) return { ok: false, message: GENERIC_FAIL };
  if (!rateLimit(`login-ip:${ip}`, 30, 15 * 60 * 1000)) {
    return { ok: false, message: "Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу." };
  }
  const emp = await prisma.employee.findFirst({ where: { OR: [{ loginName: login }, { email: login }] } });
  if (emp?.lockedUntil && emp.lockedUntil > new Date()) {
    return { ok: false, message: "Олон удаа буруу оролдсон тул 15 минут түр хаагдлаа." };
  }
  // Always run bcrypt so response time does not reveal whether the account exists.
  const valid = await bcrypt.compare(password, emp?.passwordHash ?? (await dummyHash()));
  if (!emp || !emp.passwordHash || !valid) {
    if (emp) {
      const count = emp.failedLoginCount + 1;
      await prisma.employee.update({
        where: { id: emp.id },
        data: { failedLoginCount: count >= LOCK_AFTER ? 0 : count, lockedUntil: count >= LOCK_AFTER ? new Date(Date.now() + LOCK_MS) : null },
      });
      if (count >= LOCK_AFTER) await audit(null, "LOGIN_LOCKED", "EMPLOYEE", emp.id, { ip });
    }
    return { ok: false, message: GENERIC_FAIL };
  }
  if (!emp.isActive || emp.employmentStatus !== "ACTIVE") {
    await audit(emp.id, "LOGIN_DENIED_INACTIVE", "EMPLOYEE", emp.id, { ip });
    return { ok: false, message: "Таны эрх хаагдсан байна. Хүний нөөц эсвэл системийн админд хандана уу." };
  }
  await prisma.employee.update({ where: { id: emp.id }, data: { failedLoginCount: 0, lockedUntil: null, lastActivityAt: new Date() } });
  await audit(emp.id, "LOGIN", "EMPLOYEE", emp.id, { ip });
  return { ok: true, employeeId: emp.id };
}

export async function createSession(employeeId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const ua = (await headers()).get("user-agent")?.slice(0, 200) ?? null;
  await prisma.session.create({ data: { tokenHash: sha256(token), employeeId, expiresAt, userAgent: ua } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const s = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, select: { id: true } });
    // This browser must not receive the signed-out employee's private notifications.
    if (s) await revokeSubscriptions({ sessionIds: [s.id] }, "LOGOUT");
    await prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
  }
  jar.delete(SESSION_COOKIE);
}

/**
 * Invalidate every session of an employee (deactivation, password change or
 * reset). Push subscriptions registered from those sessions are deactivated
 * too. Returns the number of sessions removed.
 */
export async function revokeSessions(employeeId: string, exceptCurrent = false): Promise<number> {
  if (!exceptCurrent) {
    await revokeSubscriptions({ employeeId }, "SESSIONS_REVOKED");
    return (await prisma.session.deleteMany({ where: { employeeId } })).count;
  }
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const where = { employeeId, ...(token ? { tokenHash: { not: sha256(token) } } : {}) };
  const ids = (await prisma.session.findMany({ where, select: { id: true } })).map((s) => s.id);
  if (ids.length) await revokeSubscriptions({ sessionIds: ids }, "SESSIONS_REVOKED");
  return (await prisma.session.deleteMany({ where })).count;
}

/** Path of the current request as seen by middleware ("/" when unknown). */
export async function currentPath(): Promise<string> {
  return (await headers()).get(PATH_HEADER) || "/";
}

/** Session + employee of the request (no mustChangePassword gate). */
const sessionActor = cache(async (): Promise<{ actor: Actor; sessionId: string } | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) } });
  const now = Date.now();
  if (!session || session.expiresAt.getTime() < now || session.lastSeenAt.getTime() < now - SESSION_IDLE_MS) return null;
  const actor = await loadActor(session.employeeId);
  if (!actor) return null;
  if (session.lastSeenAt.getTime() < now - TOUCH_EVERY_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } });
    await prisma.employee.update({ where: { id: actor.id }, data: { lastActivityAt: new Date(now) } });
  }
  return { actor, sessionId: session.id };
});

/**
 * The signed-in, active employee, or null. Re-validated on every request.
 * While an administrator-forced password change is pending, the employee
 * counts as signed in ONLY on the password page (enforced for pages, server
 * actions and API routes alike).
 */
export const getUser = cache(async (): Promise<Actor | null> => {
  const s = await sessionActor();
  if (!s) return null;
  if (s.actor.mustChangePassword && (await currentPath()) !== PASSWORD_CHANGE_PATH) return null;
  return s.actor;
});

/** Id of the current session (push subscriptions are bound to it). */
export async function currentSessionId(): Promise<string | null> {
  return (await sessionActor())?.sessionId ?? null;
}

export async function requireUser(): Promise<Actor> {
  const s = await sessionActor();
  if (!s) {
    const path = safeAppPath(await currentPath());
    redirect(path && path !== "/" ? `/login?next=${encodeURIComponent(path)}` : "/login");
  }
  if (s.actor.mustChangePassword && (await currentPath()) !== PASSWORD_CHANGE_PATH) redirect(PASSWORD_CHANGE_PATH);
  return s.actor;
}

export async function requireManager(): Promise<Actor> {
  const u = await requireUser();
  if (!isManager(u)) {
    await audit(u.id, "ACCESS_DENIED", "ROLE", "MANAGER");
    throw new AccessError();
  }
  return u;
}

export async function requireAdmin(): Promise<Actor> {
  const u = await requireUser();
  if (!isAdmin(u)) {
    await audit(u.id, "ACCESS_DENIED", "ROLE", "SYSTEM_ADMIN");
    throw new AccessError();
  }
  return u;
}

/** Per-user mutation throttle shared by all server actions. */
export function guardMutation(actor: Actor) {
  if (!rateLimit(`mut:${actor.id}`, 60, 60_000)) throw new AccessError("Хэт олон үйлдэл хийлээ. Түр хүлээгээд дахин оролдоно уу.");
}
