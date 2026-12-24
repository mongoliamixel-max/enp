"use server";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import type { ActionState } from "@/lib/action-state";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { checkActivationCode, completeActivation } from "@/server/activation";
import { rateLimit } from "@/server/rate-limit";
import { BCRYPT_COST, normalizeLogin, clientIp, createSession, destroySession, requireUser, revokeSessions, validatePassword, verifyLogin } from "@/server/auth";
import { run, str } from "@/app/actions/run";
import { DomainError } from "@/server/tasks";
import { safeNext } from "@/lib/notify-links";

export async function loginAction(_: ActivationState, fd: FormData): Promise<ActivationState> {
  const login = normalizeLogin(str(fd, "login"));
  const password = str(fd, "password");
  const ip = await clientIp();
  if (/^\d{8}$/.test(login) && /^[a-z2-9]{4}-?[a-z2-9]{4}$/i.test(password) && rateLimit(`activate:${ip}`, 10, 15 * 60 * 1000)) {
    const c = await checkActivationCode(password);
    if (c.ok && c.phoneLogin && c.suggestedLogin === login) {
      return { step: 2, code: password, firstName: c.firstName, suggestedLogin: login, phoneLogin: true, reset: c.purpose === "RESET" };
    }
  }
  const r = await verifyLogin(login, password, ip);
  if (!r.ok) return { step: 1, error: r.message };
  await createSession(r.employeeId);
  // Validated relative path only (e.g. a notification deep link) — never an external URL.
  redirect(safeNext(str(fd, "next")));
}

export async function logoutAction() {
  await destroySession();
  redirect("/login?bye=1"); // the login page then clears client-side caches/storage
}

export type ActivationState =
  | null
  | { step: 1; error?: string }
  | { step: 2; code: string; firstName: string; suggestedLogin: string; phoneLogin: boolean; reset: boolean; error?: string };

export async function activationAction(prev: ActivationState, fd: FormData): Promise<ActivationState> {
  const ip = await clientIp();
  if (!rateLimit(`activate:${ip}`, 10, 15 * 60 * 1000)) {
    return { step: 1, error: "Хэт олон оролдлого хийлээ. 15 минутын дараа дахин оролдоно уу." };
  }
  const code = str(fd, "code");
  if (str(fd, "step") !== "2") {
    const c = await checkActivationCode(code);
    if (!c.ok) return { step: 1, error: c.message };
    return { step: 2, code, firstName: c.firstName, suggestedLogin: c.suggestedLogin, phoneLogin: c.phoneLogin, reset: c.purpose === "RESET" };
  }
  const r = await completeActivation({ code, loginName: str(fd, "loginName"), password: str(fd, "password"), confirm: str(fd, "confirm") });
  if (!r.ok) {
    if (prev && prev.step === 2) return { ...prev, error: r.message };
    return { step: 1, error: r.message };
  }
  await createSession(r.employeeId);
  redirect("/?ok=activated");
}

export async function changePasswordAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    if (!rateLimit(`pw:${user.id}`, 5, 15 * 60 * 1000)) throw new DomainError("Хэт олон оролдлого. Түр хүлээнэ үү.");
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: user.id } });
    if (!emp.passwordHash || !(await bcrypt.compare(str(fd, "current"), emp.passwordHash))) throw new DomainError("Одоогийн нууц үг буруу байна.");
    const next = str(fd, "password");
    const err = validatePassword(next);
    if (err) throw new DomainError(err);
    if (next !== str(fd, "confirm")) throw new DomainError("Шинэ нууц үг таарахгүй байна.");
    if (await bcrypt.compare(next, emp.passwordHash)) throw new DomainError("Шинэ нууц үг өмнөхөөсөө өөр байх ёстой.");
    await prisma.employee.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(next, BCRYPT_COST), mustChangePassword: false, passwordChangedAt: new Date() } });
    await revokeSessions(user.id, true); // sign out other devices
    await audit(user.id, "PASSWORD_CHANGED", "EMPLOYEE", user.id, { forced: emp.mustChangePassword });
    return "Нууц үг солигдлоо. Бусад төхөөрөмжөөс гарлаа.";
  }, []);
}
