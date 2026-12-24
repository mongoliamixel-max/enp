// Account activation with administrator-issued, single-use, expiring codes.
// Only an HMAC of a code is stored; the plain code is shown to the admin once.
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/server/db";
import { audit, isUniqueViolation } from "@/server/audit";
import { hashingSecret } from "@/server/env";
import { BCRYPT_COST, normalizeLogin, validatePassword } from "@/server/auth";
import { normalizePhone } from "@/lib/format";
import { DomainError } from "@/server/tasks";

export const ACTIVATION_TTL_MS = 72 * 60 * 60 * 1000;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function generateCode(): string {
  const bytes = crypto.randomBytes(8);
  const raw = Array.from(bytes, (b) => ALPHABET[b % 32]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashCode(code: string): string {
  return crypto.createHmac("sha256", hashingSecret()).update(normalizeCode(code)).digest("hex");
}

function timelyLogin(employee: { dataSource: string; phone: string | null }) {
  if (employee.dataSource !== "TIMELY") return null;
  const phone = normalizePhone(employee.phone);
  return phone?.length === 8 ? phone : null;
}

/** Issue a new code (revokes earlier unused ones). ACTIVATE for new accounts, RESET for a forgotten password. */
export async function issueActivationCode(employeeId: string, actorId: string): Promise<{ code: string; purpose: "ACTIVATE" | "RESET"; expiresAt: Date }> {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw new DomainError("Ажилтан олдсонгүй.");
  if (!emp.isActive || emp.employmentStatus !== "ACTIVE") throw new DomainError("Хандалт хаагдсан ажилтанд код үүсгэх боломжгүй.");
  const phone = timelyLogin(emp);
  if (emp.dataSource === "TIMELY" && !phone) throw new DomainError("Timely дээрх утасны дугаарыг шалгана уу.");
  if (phone && await prisma.employee.findFirst({ where: { NOT: { id: employeeId }, OR: [{ phone }, { loginName: phone }, { email: phone }] } })) {
    throw new DomainError("Утасны дугаар давхардсан байна. Бүртгэлийг шалгана уу.");
  }
  const purpose = emp.passwordHash ? "RESET" : "ACTIVATE";
  const expiresAt = new Date(Date.now() + ACTIVATION_TTL_MS);
  await revokeCodes(employeeId, "REPLACED");
  for (let i = 0; i < 5; i++) {
    const code = generateCode();
    try {
      await prisma.employeeInvitation.create({ data: { employeeId, codeHash: hashCode(code), purpose, createdById: actorId, expiresAt } });
      await audit(actorId, purpose === "ACTIVATE" ? "ACTIVATION_CODE_ISSUED" : "RESET_CODE_ISSUED", "EMPLOYEE", employeeId, { expiresAt });
      return { code, purpose, expiresAt };
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  throw new DomainError("Код үүсгэж чадсангүй. Дахин оролдоно уу.");
}

export async function revokeCodes(employeeId: string, reason: string) {
  await prisma.employeeInvitation.updateMany({
    where: { employeeId, usedAt: null, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
}

const INVALID = "Код буруу, хугацаа нь дууссан эсвэл ашиглагдсан байна. Админаас шинэ код авна уу.";

async function findValid(code: string, now: Date) {
  if (normalizeCode(code).length !== 8) return null;
  const inv = await prisma.employeeInvitation.findUnique({ where: { codeHash: hashCode(code) }, include: { employee: true } });
  if (!inv || inv.usedAt || inv.revokedAt || inv.expiresAt <= now) return null;
  if (inv.employee.dataSource === "TIMELY" && !timelyLogin(inv.employee)) return null;
  if (!inv.employee.isActive || inv.employee.employmentStatus !== "ACTIVE") return null;
  if (!["ACTIVATE", "RESET"].includes(inv.purpose)) return null;
  return inv;
}

/** Step 1: check a code and return what the form needs (no state is changed). */
export async function checkActivationCode(code: string, now = new Date()) {
  const inv = await findValid(code, now);
  if (!inv) return { ok: false as const, message: INVALID };
  return {
    ok: true as const,
    firstName: inv.employee.firstName ?? inv.employee.fullName,
    purpose: inv.purpose as "ACTIVATE" | "RESET",
    phoneLogin: inv.employee.dataSource === "TIMELY",
    suggestedLogin: timelyLogin(inv.employee) ?? inv.employee.loginName ?? normalizePhone(inv.employee.phone) ?? "",
  };
}

/** Step 2: set login name + password, consume the code (single use, transactional). */
export async function completeActivation(
  input: { code: string; loginName: string; password: string; confirm: string },
  now = new Date(),
): Promise<{ ok: true; employeeId: string } | { ok: false; message: string }> {
  const inv = await findValid(input.code, now);
  if (!inv) return { ok: false, message: INVALID };
  const login = normalizeLogin(input.loginName);
  const phone = timelyLogin(inv.employee);
  if (phone && login !== phone) return { ok: false, message: "Timely-д бүртгэлтэй дугаараа ашиглана уу." };
  if (phone && normalizeCode(input.password) === normalizeCode(input.code)) return { ok: false, message: "Түр нууц үгээс өөр нууц үг сонгоно уу." };
  if (!/^[a-z0-9._@-]{3,40}$/.test(login)) {
    return { ok: false, message: "Нэвтрэх нэр 3–40 тэмдэгт, латин үсэг, тоо, цэг, зураас байж болно." };
  }
  const pwErr = validatePassword(input.password);
  if (pwErr) return { ok: false, message: pwErr };
  if (input.password !== input.confirm) return { ok: false, message: "Нууц үг таарахгүй байна." };
  const taken = await prisma.employee.findFirst({ where: { OR: [{ loginName: login }, { email: login }], NOT: { id: inv.employeeId } } });
  if (taken) return { ok: false, message: "Энэ нэвтрэх нэрийг өөр хүн ашиглаж байна. Өөр нэр сонгоно уу." };
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  try {
    await prisma.$transaction(async (tx) => {
      const used = await tx.employeeInvitation.updateMany({
        where: { id: inv.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (used.count !== 1) throw new Error("USED");
      await tx.employee.update({
        where: { id: inv.employeeId },
        // The person chose this password themselves: no forced change afterwards.
        data: { loginName: login, passwordHash, activatedAt: inv.employee.activatedAt ?? now, failedLoginCount: 0, lockedUntil: null, mustChangePassword: false, passwordChangedAt: now },
      });
      await tx.session.deleteMany({ where: { employeeId: inv.employeeId } });
      // Devices of the old sessions must not keep receiving this person's notifications.
      await tx.pushSubscription.updateMany({ where: { employeeId: inv.employeeId, isActive: true }, data: { isActive: false, revokedAt: now, revokeReason: inv.purpose === "RESET" ? "PASSWORD_RESET" : "ACTIVATED" } });
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, message: "Энэ нэвтрэх нэрийг өөр хүн ашиглаж байна. Өөр нэр сонгоно уу." };
    if (e instanceof Error && e.message === "USED") return { ok: false, message: INVALID };
    throw e;
  }
  await audit(inv.employeeId, inv.purpose === "RESET" ? "PASSWORD_RESET" : "ACCOUNT_ACTIVATED", "EMPLOYEE", inv.employeeId);
  return { ok: true, employeeId: inv.employeeId };
}
