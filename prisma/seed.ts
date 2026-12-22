// Development seed (refuses to run in production). Idempotent: never deletes
// data and never overwrites an existing password. Creates the three roles, a
// few departments, the administrator and clearly labelled "(тест)" accounts
// so the app can be tried end-to-end. No real phone numbers are invented.
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { type RoleCode } from "../src/lib/constants";
import { ensureReferenceData } from "../src/server/reference-data";

const prisma = new PrismaClient();

const DEPARTMENTS = [
  { code: "MGMT", name: "Удирдлага" },
  { code: "SALES", name: "Борлуулалт" },
  { code: "FIN", name: "Санхүү" },
  { code: "HR", name: "Хүний нөөц" },
];

const PEOPLE: { code: string; name: string; email: string | null; login: string; dept: string; position: string; roles: RoleCode[]; scope?: string[] }[] = [
  { code: "ENP-0001", name: "Админ (та)", email: "admin@enp.test", login: "admin", dept: "MGMT", position: "Системийн админ", roles: ["SYSTEM_ADMIN", "MANAGER"], scope: ["MGMT", "SALES", "FIN", "HR"] },
  { code: "ENP-T001", name: "Бат-Эрдэнэ (тест)", email: null, login: "bat", dept: "SALES", position: "Борлуулалтын менежер", roles: ["MANAGER"], scope: ["SALES"] },
  { code: "ENP-T002", name: "Сарангэрэл (тест)", email: null, login: "saraa", dept: "SALES", position: "Борлуулагч", roles: [] },
  { code: "ENP-T003", name: "Тэмүүлэн (тест)", email: null, login: "temuulen", dept: "FIN", position: "Нягтлан бодогч", roles: [] },
  { code: "ENP-T004", name: "Номин (тест)", email: null, login: "nomin", dept: "HR", position: "Хүний нөөцийн мэргэжилтэн", roles: [] },
];

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") {
    throw new Error("Demo seed is disabled in production.");
  }
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password || password.length < 8) throw new Error("SEED_DEMO_PASSWORD (8+ тэмдэгт) .env-д тохируулна уу. Seed зөвхөн хөгжүүлэлтэд.");
  const hash = await bcrypt.hash(password, 12);

  await ensureReferenceData();
  for (const d of DEPARTMENTS) {
    const byName = await prisma.department.findUnique({ where: { name: d.name } });
    if (!byName) await prisma.department.upsert({ where: { code: d.code }, create: d, update: {} });
  }
  const deptId = async (code: string) =>
    (await prisma.department.findFirst({ where: { OR: [{ code }, { name: DEPARTMENTS.find((x) => x.code === code)!.name }] } }))!.id;

  for (const p of PEOPLE) {
    const departmentId = await deptId(p.dept);
    let emp = await prisma.employee.findUnique({ where: { employeeCode: p.code } });
    if (!emp) {
      emp = await prisma.employee.create({
        data: { employeeCode: p.code, fullName: p.name, firstName: p.name, email: p.email, departmentId, position: p.position, isTestParticipant: true },
      });
    }
    if (!emp.passwordHash) {
      const taken = await prisma.employee.findFirst({ where: { loginName: p.login, NOT: { id: emp.id } } });
      emp = await prisma.employee.update({ where: { id: emp.id }, data: { passwordHash: hash, loginName: taken ? null : p.login, activatedAt: new Date() } });
    } else if (!emp.loginName) {
      const taken = await prisma.employee.findFirst({ where: { loginName: p.login } });
      if (!taken) emp = await prisma.employee.update({ where: { id: emp.id }, data: { loginName: p.login } });
    }
    for (const r of ["EMPLOYEE", ...p.roles] as RoleCode[]) {
      const role = await prisma.role.findUniqueOrThrow({ where: { code: r } });
      await prisma.employeeRole.upsert({ where: { employeeId_roleId: { employeeId: emp.id, roleId: role.id } }, create: { employeeId: emp.id, roleId: role.id }, update: {} });
    }
    for (const s of p.scope ?? []) {
      const id = await deptId(s);
      await prisma.managerScope.upsert({ where: { employeeId_departmentId: { employeeId: emp.id, departmentId: id } }, create: { employeeId: emp.id, departmentId: id }, update: {} });
    }
  }
  console.log(`Seed OK. Нэвтрэх: admin (эсвэл admin@enp.test), bat, saraa, temuulen, nomin / (SEED_DEMO_PASSWORD)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
