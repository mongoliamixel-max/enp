// First system administrator (works in production too). Creates — or
// promotes — an employee to SYSTEM_ADMIN + MANAGER and prints a single-use
// activation code ONCE. The person then opens <APP_URL>/activate.
//
// Usage:
//   npx tsx scripts/create-admin.ts "Овог Нэр"            # new employee
//   npx tsx scripts/create-admin.ts --login admin           # existing login name / e-mail
//   ... --grant-reset   also grant the right to reset OTHER administrators'
//                       passwords (bootstrap the first holder; see docs/pwa-notifications.md)
import "./load-env";

async function main() {
  const { prisma } = await import("../src/server/db");
  const { ensureReferenceData } = await import("../src/server/reference-data");
  const { issueActivationCode } = await import("../src/server/activation");
  const { audit } = await import("../src/server/audit");
  const { appConfig } = await import("../src/server/env");
  await ensureReferenceData();
  const grantReset = process.argv.includes("--grant-reset");
  const args = process.argv.slice(2).filter((a) => a !== "--grant-reset");
  let emp;
  if (args[0] === "--login") {
    const login = (args[1] ?? "").toLowerCase();
    emp = await prisma.employee.findFirst({ where: { OR: [{ loginName: login }, { email: login }] } });
    if (!emp) throw new Error("Ийм нэвтрэх нэртэй ажилтан олдсонгүй.");
  } else {
    const name = args.join(" ").trim();
    if (name.length < 2) throw new Error('Нэрийг бичнэ үү: npx tsx scripts/create-admin.ts "Овог Нэр"');
    const parts = name.split(/\s+/);
    emp = await prisma.employee.create({
      data: { employeeCode: `ADM-${Date.now()}`, fullName: name, firstName: parts[parts.length - 1], lastName: parts.length > 1 ? parts[0] : null, dataSource: "MANUAL" },
    });
  }
  for (const code of ["EMPLOYEE", "MANAGER", "SYSTEM_ADMIN"]) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    await prisma.employeeRole.upsert({ where: { employeeId_roleId: { employeeId: emp.id, roleId: role.id } }, create: { employeeId: emp.id, roleId: role.id }, update: {} });
  }
  await prisma.employee.update({ where: { id: emp.id }, data: { isActive: true, employmentStatus: "ACTIVE", ...(grantReset ? { canResetAdminPasswords: true } : {}) } });
  if (grantReset) await audit(null, "ADMIN_RESET_RIGHT_GRANTED", "EMPLOYEE", emp.id, { via: "create-admin script" });
  const { code, expiresAt } = await issueActivationCode(emp.id, emp.id);
  await audit(null, "ADMIN_BOOTSTRAP", "EMPLOYEE", emp.id);
  console.log(`\nСистемийн админ: ${emp.fullName}`);
  console.log(`Идэвхжүүлэх код: ${code}  (нэг удаа, ${expiresAt.toISOString()} хүртэл)`);
  console.log(`Хаяг: ${appConfig().appUrl}/activate`);
  if (grantReset) console.log("«Админы нууц үг солих» тусгай эрх олгогдлоо.");
  console.log("");
  await prisma.$disconnect();
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
