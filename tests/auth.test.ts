import { beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/server/db";
import { checkActivationCode, completeActivation, hashCode, issueActivationCode, ACTIVATION_TTL_MS } from "@/server/activation";
import { normalizeLogin, verifyLogin } from "@/server/auth";
import { loadActor } from "@/server/access";
import { deactivateEmployee } from "@/server/employees";
import { mkEmp, resetDb } from "./helpers";

beforeEach(resetDb);

it("Timely: temporary password binds to phone and cannot be reused", async () => {
  const admin = await mkEmp("Admin", { roles: ["SYSTEM_ADMIN"] });
  const emp = await mkEmp("Worker", { activated: false });
  const phone = "99112233";
  await prisma.employee.update({ where: { id: emp.id }, data: { phone, dataSource: "TIMELY" } });
  const { code } = await issueActivationCode(emp.id, admin.id);
  expect(await checkActivationCode(code)).toMatchObject({ phoneLogin: true, suggestedLogin: phone });
  const input = { code, loginName: phone, password: "New-pass2026", confirm: "New-pass2026" };
  expect((await completeActivation({ ...input, loginName: "other" })).ok).toBe(false);
  expect((await completeActivation({ ...input, password: code, confirm: code })).ok).toBe(false);
  expect((await completeActivation(input)).ok).toBe(true);
  expect((await completeActivation(input)).ok).toBe(false);
  expect((await verifyLogin("+976 " + phone, input.password, "phone-test")).ok).toBe(true);
});

describe("Ажилтны бүртгэл идэвхжүүлэх", () => {
  it("админы код нэг удаа ажиллаж, нэвтрэх нэр/нууц үг тохируулна", async () => {
    const admin = await mkEmp("Админ", { roles: ["SYSTEM_ADMIN"] });
    const emp = await mkEmp("Болд", { activated: false });
    await prisma.employee.update({ where: { id: emp.id }, data: { phone: "99112233" } });
    const { code, purpose } = await issueActivationCode(emp.id, admin.id);
    expect(purpose).toBe("ACTIVATE");
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // only the HMAC is stored
    const inv = await prisma.employeeInvitation.findFirstOrThrow({ where: { employeeId: emp.id } });
    expect(inv.codeHash).toBe(hashCode(code));
    expect(inv.codeHash).not.toContain(code.replace("-", ""));

    const check = await checkActivationCode(code.toLowerCase());
    expect(check).toMatchObject({ ok: true, suggestedLogin: "99112233" });
    // not yet able to log in (no password)
    expect(await loadActor(emp.id)).toBeNull();

    const r = await completeActivation({ code, loginName: "99112233", password: "Нууц-ug-2026", confirm: "Нууц-ug-2026" });
    expect(r.ok).toBe(true);
    expect(await loadActor(emp.id)).not.toBeNull();
    // single use
    const again = await completeActivation({ code, loginName: "other", password: "Password-2", confirm: "Password-2" });
    expect(again.ok).toBe(false);
  });

  it("хугацаа дууссан, цуцлагдсан код, идэвхгүй ажилтны код ажиллахгүй", async () => {
    const admin = await mkEmp("Админ", { roles: ["SYSTEM_ADMIN"] });
    const emp = await mkEmp("Болд", { activated: false });
    const first = await issueActivationCode(emp.id, admin.id);
    const second = await issueActivationCode(emp.id, admin.id); // revokes the first
    expect((await checkActivationCode(first.code)).ok).toBe(false);
    expect((await checkActivationCode(second.code, new Date(Date.now() + ACTIVATION_TTL_MS + 1000))).ok).toBe(false);
    await deactivateEmployee(emp.id, admin.id, "test");
    expect((await checkActivationCode(second.code)).ok).toBe(false);
    await expect(issueActivationCode(emp.id, admin.id)).rejects.toThrow();
  });

  it("сул нууц үг, давхардсан нэвтрэх нэрийг хүлээж авахгүй", async () => {
    const admin = await mkEmp("Админ", { roles: ["SYSTEM_ADMIN"] });
    const taken = await mkEmp("Бусад");
    await prisma.employee.update({ where: { id: taken.id }, data: { loginName: "bold" } });
    const emp = await mkEmp("Болд", { activated: false });
    const { code } = await issueActivationCode(emp.id, admin.id);
    expect((await completeActivation({ code, loginName: "x1", password: "short", confirm: "short" })).ok).toBe(false);
    expect((await completeActivation({ code, loginName: "boldx", password: "12345678", confirm: "12345678" })).ok).toBe(false);
    expect((await completeActivation({ code, loginName: "bold", password: "GoodPass-1", confirm: "GoodPass-1" })).ok).toBe(false);
    expect((await completeActivation({ code, loginName: "boldx", password: "GoodPass-1", confirm: "Other-123" })).ok).toBe(false);
  });
});

describe("Нэвтрэлт", () => {
  it("нэр эсвэл утасны дугаар ганцаараа хангалтгүй — нууц үг заавал", async () => {
    const e = await mkEmp("Болд");
    await prisma.employee.update({ where: { id: e.id }, data: { loginName: "99112233", passwordHash: await bcrypt.hash("Correct-pass1", 4), phone: "99112233" } });
    expect((await verifyLogin("Болд", "", "ip1")).ok).toBe(false);
    expect((await verifyLogin("99112233", "", "ip1")).ok).toBe(false);
    expect((await verifyLogin("9911 2233", "wrong-pass", "ip1")).ok).toBe(false);
    const ok = await verifyLogin("+976 9911-2233", "Correct-pass1", "ip1");
    expect(ok.ok).toBe(true);
  });

  it("5 удаа буруу оролдвол түр хаагдана; хаагдсан ажилтан нэвтэрч чадахгүй", async () => {
    const e = await mkEmp("Болд");
    await prisma.employee.update({ where: { id: e.id }, data: { loginName: "bold", passwordHash: await bcrypt.hash("Correct-pass1", 4) } });
    for (let i = 0; i < 5; i++) await verifyLogin("bold", "bad-pass-x", "ip2");
    const locked = await verifyLogin("bold", "Correct-pass1", "ip2");
    expect(locked).toMatchObject({ ok: false });
    expect((locked as { message: string }).message).toContain("түр хаагдлаа");

    const f = await mkEmp("Гарсан");
    await prisma.employee.update({ where: { id: f.id }, data: { loginName: "gone", passwordHash: await bcrypt.hash("Correct-pass1", 4), isActive: false, employmentStatus: "TERMINATED" } });
    expect((await verifyLogin("gone", "Correct-pass1", "ip3")).ok).toBe(false);
  });

  it("утасны дугаарыг нормчилно", () => {
    expect(normalizeLogin(" +976 9911-2233 ")).toBe("99112233");
    expect(normalizeLogin("Bold.B")).toBe("bold.b");
  });
});
