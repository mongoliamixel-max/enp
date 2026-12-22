// Remove seeded / demo / mock accounts from the ACTIVE application, safely.
//
//   npm run cleanup:test-users                          # report only (default)
//   npm run cleanup:test-users -- --apply               # backup + deactivate
//   npm run cleanup:test-users -- --apply --delete-unused   # also delete test
//                                                       # accounts that have NO history
//
// What counts as a test account: isTestParticipant = true, dataSource MOCK/TEST,
// or a seed code (ENP-T001 …). Real employees are never matched.
// Rules:
//   * a JSON backup of every matched account and its relations is written to
//     backups/ BEFORE any change (git-ignored; keep it for a possible restore);
//   * accounts with SYSTEM_ADMIN are NEVER changed automatically — they are
//     listed for a manual decision in /management/employees;
//   * accounts with task / request / notification history are only
//     DEACTIVATED (reversible: «Хандалт сэргээх»), so history stays intact;
//   * deletion happens only with --delete-unused and only without history.
import "./load-env";
import fs from "fs";
import path from "path";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const deleteUnused = args.includes("--delete-unused");

async function main() {
  const { prisma } = await import("../src/server/db");
  try {
    const matched = await prisma.employee.findMany({
      where: { OR: [{ isTestParticipant: true }, { dataSource: { in: ["MOCK", "TEST"] } }, { employeeCode: { startsWith: "ENP-T" } }] },
      include: {
        roles: { include: { role: true } },
        _count: { select: { tasksCreated: true, taskAssignments: true, requestsMade: true, requestsReceived: true, notifications: true, taskEvents: true, auditLogs: true } },
      },
      orderBy: { employeeCode: "asc" },
    });
    const rows = matched.map((e) => {
      const roles = e.roles.map((r) => r.role.code);
      const c = e._count;
      const history = c.tasksCreated + c.taskAssignments + c.requestsMade + c.requestsReceived + c.notifications + c.taskEvents;
      const action = roles.includes("SYSTEM_ADMIN") ? "MANUAL_REVIEW" : !e.isActive ? "ALREADY_INACTIVE" : history > 0 || !deleteUnused ? "DEACTIVATE" : "DELETE";
      return { e, roles, history, action };
    });

    console.log(`${apply ? "ӨӨРЧИЛЖ БАЙНА" : "ТАЙЛАН (--apply өгөөгүй тул юу ч өөрчлөхгүй)"}: ${rows.length} туршилтын бүртгэл олдлоо`);
    for (const r of rows) {
      console.log(`  ${r.e.employeeCode.padEnd(14)} ${r.e.fullName.padEnd(26)} эрх:${r.roles.join("+").padEnd(30)} түүх:${String(r.history).padStart(3)}  → ${r.action}`);
    }
    if (rows.some((r) => r.action === "MANUAL_REVIEW")) {
      console.log("\n  MANUAL_REVIEW: системийн админ эрхтэй тул автоматаар өөрчлөхгүй. Өөр жинхэнэ админ идэвхтэй болсны дараа");
      console.log("  /management/employees хуудаснаас гараар хаана уу.");
    }
    if (!apply) return;

    const todo = rows.filter((r) => r.action === "DEACTIVATE" || r.action === "DELETE");
    if (!todo.length) {
      console.log("Өөрчлөх зүйл алга.");
      return;
    }
    const backupDir = path.resolve("backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const file = path.join(backupDir, `test-users-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    const backup = await prisma.employee.findMany({
      where: { id: { in: todo.map((r) => r.e.id) } },
      include: { roles: true, managerScopes: true, invitations: true },
    });
    fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), employees: backup.map((b) => ({ ...b, passwordHash: b.passwordHash ? "[kept in DB, not exported]" : null })) }, null, 2));
    console.log(`Нөөц хуулбар: ${path.relative(process.cwd(), file)}`);

    for (const r of todo) {
      await prisma.$transaction(async (tx) => {
        if (r.action === "DELETE") {
          await tx.employee.delete({ where: { id: r.e.id } }); // roles, sessions, scopes, invitations cascade
        } else {
          await tx.employee.update({
            where: { id: r.e.id },
            data: { isActive: false, employmentStatus: "TERMINATED", isTestParticipant: true, deactivatedAt: new Date(), deactivationReason: "TEST_ACCOUNT_CLEANUP" },
          });
          await tx.session.deleteMany({ where: { employeeId: r.e.id } });
          await tx.notification.updateMany({ where: { employeeId: r.e.id, status: { in: ["QUEUED", "SENDING"] } }, data: { status: "CANCELLED", statusNote: "Туршилтын бүртгэл хаагдсан" } });
        }
        await tx.auditLog.create({ data: { actorId: null, action: r.action === "DELETE" ? "TEST_ACCOUNT_DELETED" : "TEST_ACCOUNT_DEACTIVATED", entityType: "EMPLOYEE", entityId: r.e.id, details: JSON.stringify({ code: r.e.employeeCode, backup: path.basename(file) }) } });
      });
    }
    // Tasks that only involve test accounts are flagged as test data (kept, not deleted).
    const testIds = rows.map((r) => r.e.id);
    const flagged = await prisma.task.updateMany({
      where: { isTest: false, creatorId: { in: testIds }, assignees: { every: { employeeId: { in: testIds } } } },
      data: { isTest: true },
    });
    console.log(`Дууслаа: ${todo.filter((r) => r.action === "DEACTIVATE").length} хаасан, ${todo.filter((r) => r.action === "DELETE").length} устгасан, ${flagged.count} даалгаврыг туршилтын гэж тэмдэглэсэн.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
