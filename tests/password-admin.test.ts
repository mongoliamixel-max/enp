// Administrator password reset: permissions, admin-to-admin right, step-up,
// hashing, confirmation, session/device revocation, forced change and audit.
import { beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/server/db";
import { adminResetPassword, resetPermission, setAdminResetRight, RESET_LIMIT } from "@/server/password-admin";
import { verifyLogin } from "@/server/auth";
import { registerSubscription } from "@/server/push/webpush";
import { actorOf, mkEmp, resetDb } from "./helpers";

const ADMIN_PW = "Admin-pass-2026";
const NEW_PW = "Shine-nuuts-2026";

async function setup() {
  const adminRow = await mkEmp("Админ", { roles: ["SYSTEM_ADMIN"] });
  const otherAdminRow = await mkEmp("Админ 2", { roles: ["SYSTEM_ADMIN"] });
  const mgrRow = await mkEmp("Менежер", { roles: ["MANAGER"] });
  const empRow = await mkEmp("Ажилтан");
  const hash = await bcrypt.hash(ADMIN_PW, 4);
  for (const [i, e] of [adminRow, otherAdminRow, mgrRow, empRow].entries()) {
    await prisma.employee.update({ where: { id: e.id }, data: { passwordHash: hash, loginName: `user${i}` } });
  }
  return { admin: await actorOf(adminRow.id), otherAdmin: await actorOf(otherAdminRow.id), mgr: await actorOf(mgrRow.id), emp: await actorOf(empRow.id) };
}

const input = (targetId: string, extra: Partial<{ password: string; confirm: string; mustChange: boolean; actorPassword: string }> = {}) => ({
  targetId,
  password: NEW_PW,
  confirm: NEW_PW,
  mustChange: true,
  actorPassword: ADMIN_PW,
  ...extra,
});

beforeEach(resetDb);

describe("Админ нууц үг солих", () => {
  it("эрхийн дүрэм: админ бус, өөрийгөө, өөр админ (тусгай эрхгүй)", () => {
    const a = { id: "a", roles: ["SYSTEM_ADMIN"], canResetAdminPasswords: false };
    expect(resetPermission({ ...a, roles: ["MANAGER"] }, { id: "b", roles: ["EMPLOYEE"] })).toBe("not-admin");
    expect(resetPermission(a, { id: "a", roles: ["SYSTEM_ADMIN"] })).toBe("self");
    expect(resetPermission(a, { id: "b", roles: ["SYSTEM_ADMIN"] })).toBe("admin-target");
    expect(resetPermission({ ...a, canResetAdminPasswords: true }, { id: "b", roles: ["SYSTEM_ADMIN"] })).toBe("ok");
    expect(resetPermission(a, { id: "b", roles: ["EMPLOYEE"] })).toBe("ok");
  });

  it("менежер, ажилтан солих боломжгүй; админ өөрийн нууц үгээ буруу оруулбал татгалзана", async () => {
    const o = await setup();
    await expect(adminResetPassword(o.mgr, input(o.emp.id))).rejects.toThrow(/эрх/);
    await expect(adminResetPassword(o.emp, input(o.mgr.id))).rejects.toThrow(/эрх/);
    await expect(adminResetPassword(o.admin, input(o.emp.id, { actorPassword: "wrong-pass-1" }))).rejects.toThrow(/админы/);
    await expect(adminResetPassword(o.admin, input(o.admin.id))).rejects.toThrow(/Өөрийн/);
    expect(await verifyLogin("user3", ADMIN_PW, "t")).toMatchObject({ ok: true }); // unchanged
  });

  it("баталгаажуулалт таарахгүй, сул нууц үгийг татгалзана", async () => {
    const o = await setup();
    await expect(adminResetPassword(o.admin, input(o.emp.id, { confirm: "Other-pass-2026" }))).rejects.toThrow(/таарахгүй/);
    await expect(adminResetPassword(o.admin, input(o.emp.id, { password: "123", confirm: "123" }))).rejects.toThrow();
  });

  it("амжилттай: bcrypt hash, бүх сесс + төхөөрөмж хүчингүй, дараагийн нэвтрэлтэд солихыг шаардана, аудитад нууц үг байхгүй", async () => {
    const o = await setup();
    await prisma.session.create({ data: { tokenHash: "s1", employeeId: o.emp.id, expiresAt: new Date(Date.now() + 3600_000) } });
    await prisma.session.create({ data: { tokenHash: "s2", employeeId: o.emp.id, expiresAt: new Date(Date.now() + 3600_000) } });
    await registerSubscription(o.emp.id, null, { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "B" + "A".repeat(86), auth: "abcdefghijklmnopqrstuv" } });
    const r = await adminResetPassword(o.admin, input(o.emp.id));
    expect(r).toEqual({ sessionsRevoked: 2, mustChange: true });
    const e = await prisma.employee.findUniqueOrThrow({ where: { id: o.emp.id } });
    expect(e.passwordHash).not.toContain(NEW_PW);
    expect(await bcrypt.compare(NEW_PW, e.passwordHash!)).toBe(true);
    expect(e.mustChangePassword).toBe(true);
    expect(await prisma.session.count({ where: { employeeId: o.emp.id } })).toBe(0);
    expect(await prisma.pushSubscription.count({ where: { employeeId: o.emp.id, isActive: true } })).toBe(0);
    expect(await verifyLogin("user3", ADMIN_PW, "t")).toMatchObject({ ok: false });
    expect(await verifyLogin("user3", NEW_PW, "t")).toMatchObject({ ok: true });
    expect((await actorOf(o.emp.id)).mustChangePassword).toBe(true);

    const logs = await prisma.auditLog.findMany({ where: { action: "ADMIN_PASSWORD_RESET" } });
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) {
      const text = JSON.stringify(l);
      expect(text).not.toContain(NEW_PW);
      expect(text).not.toContain(ADMIN_PW);
      expect(text).not.toContain("$2a$");
    }
  });

  it("өөр админы нууц үг: тусгай эрхтэй админ л солино; эрхийг зөвхөн эзэмшигч олгоно, сүүлчийнхийг хасахгүй", async () => {
    const o = await setup();
    await expect(adminResetPassword(o.admin, input(o.otherAdmin.id))).rejects.toThrow(/тусгай эрх/);
    await expect(setAdminResetRight(o.admin, o.otherAdmin.id, true)).rejects.toThrow();
    await prisma.employee.update({ where: { id: o.admin.id }, data: { canResetAdminPasswords: true } });
    await expect(setAdminResetRight(o.admin, o.admin.id, false)).rejects.toThrow(); // last holder
    await setAdminResetRight(o.admin, o.otherAdmin.id, true);
    await expect(setAdminResetRight(o.admin, o.emp.id, true)).rejects.toThrow(); // only admins
    const r = await adminResetPassword(o.admin, input(o.otherAdmin.id, { mustChange: false }));
    expect(r.mustChange).toBe(false);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: "ADMIN_PASSWORD_RESET", entityId: o.otherAdmin.id, details: { contains: "\"ok\":true" } } })).details).toContain("targetIsAdmin");
  });

  it("хандалт хаагдсан, идэвхжүүлээгүй ажилтан; давтамжийн хязгаар", async () => {
    const o = await setup();
    const inactive = await mkEmp("Гарсан");
    await prisma.employee.update({ where: { id: inactive.id }, data: { isActive: false, loginName: "gone" } });
    await expect(adminResetPassword(o.admin, input(inactive.id))).rejects.toThrow(/хаагдсан/);
    const fresh = await mkEmp("Шинэ", { activated: false });
    await expect(adminResetPassword(o.admin, input(fresh.id))).rejects.toThrow(/идэвхжүүлээгүй/);
    for (let i = 0; i < RESET_LIMIT; i++) await adminResetPassword(o.admin, input(o.emp.id, { confirm: "x" })).catch(() => null);
    await expect(adminResetPassword(o.admin, input(o.emp.id))).rejects.toThrow(/олон/);
  });
});
