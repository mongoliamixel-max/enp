// ONE-TIME, LOCAL DEVELOPMENT ONLY: copy the old SQLite development database
// (prisma/dev.db) into the new local MySQL database (DATABASE_URL).
//
//   npm run db:import-sqlite                 # dry run: shows what would be copied
//   npm run db:import-sqlite -- --apply      # copy (one transaction)
//   npm run db:import-sqlite -- --apply --file prisma/other.db
//
// Safety:
//   * the SQLite file is opened READ-ONLY and never modified;
//   * refuses to run when the MySQL database already contains employees or
//     tasks (never overwrites or merges business data);
//   * refuses to run in production (production starts from database/database.sql
//     without test data);
//   * sessions are NOT copied (everyone signs in again); the retired Viber
//     chatbot tables are NOT copied (their data stays in the SQLite file).
import "./load-env";
import fs from "fs";
import path from "path";
import { DatabaseSync } from "node:sqlite";
import { prisma } from "../src/server/db";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const fileArg = args.indexOf("--file");
const file = path.resolve(fileArg >= 0 ? args[fileArg + 1] : "prisma/dev.db");

// Copy order respects foreign keys. Roles are matched by code (MySQL already has them).
const TABLES = [
  "departments",
  "employees",
  "employee_roles",
  "manager_scopes",
  "employee_invitations",
  "tasks",
  "task_assignees",
  "task_events",
  "requests",
  "notifications",
  "sync_runs",
  "integration_logs",
  "system_settings",
  "audit_logs",
] as const;

type Row = Record<string, unknown>;

async function mysqlColumns(table: string): Promise<Map<string, string>> {
  const rows = await prisma.$queryRawUnsafe<{ COLUMN_NAME: string; DATA_TYPE: string }[]>(
    "SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
    table,
  );
  return new Map(rows.map((r) => [r.COLUMN_NAME, r.DATA_TYPE.toLowerCase()]));
}

function convert(value: unknown, type: string): unknown {
  if (value === null || value === undefined) return null;
  if (type === "datetime" || type === "timestamp") {
    if (typeof value === "number" || typeof value === "bigint") return new Date(Number(value));
    if (typeof value === "string") return /^\d+$/.test(value) ? new Date(Number(value)) : new Date(value);
  }
  if (type === "tinyint") return Number(value) ? 1 : 0;
  if (typeof value === "bigint") return Number(value);
  return value;
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") throw new Error("Production-д ашиглахгүй. Production нь database/database.sql-ээс эхэлнэ.");
  if (!String(process.env.DATABASE_URL).startsWith("mysql://")) throw new Error("DATABASE_URL нь mysql:// хаяг байх ёстой.");
  if (!fs.existsSync(file)) throw new Error(`SQLite файл олдсонгүй: ${file}`);
  const [emp, task] = await Promise.all([prisma.employee.count(), prisma.task.count()]);
  if (emp > 0 || task > 0) throw new Error(`MySQL санд аль хэдийн өгөгдөл байна (ажилтан ${emp}, даалгавар ${task}). Хуулахгүй.`);

  const lite = new DatabaseSync(file, { readOnly: true });
  const liteTables = new Set((lite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));

  // Role ids: SQLite id -> MySQL id, matched on code.
  const mysqlRoles = await prisma.role.findMany();
  const roleMap = new Map<string, string>();
  if (liteTables.has("roles")) {
    for (const r of lite.prepare("SELECT id, code FROM roles").all() as { id: string; code: string }[]) {
      const m = mysqlRoles.find((x) => x.code === r.code);
      if (m) roleMap.set(r.id, m.id);
    }
  }

  const plan: { table: string; rows: Row[]; cols: string[]; types: Map<string, string> }[] = [];
  for (const table of TABLES) {
    if (!liteTables.has(table)) continue;
    const types = await mysqlColumns(table);
    let rows = lite.prepare(`SELECT * FROM "${table}"`).all() as Row[];
    if (table === "employee_roles") rows = rows.filter((r) => roleMap.has(String(r.roleId))).map((r) => ({ ...r, roleId: roleMap.get(String(r.roleId)) }));
    const liteCols = rows.length ? Object.keys(rows[0]) : [];
    const cols = liteCols.filter((c) => types.has(c));
    plan.push({ table, rows, cols, types });
  }

  console.log(`${apply ? "ХУУЛЖ БАЙНА" : "ТУРШИЛТ (--apply өгөөгүй тул юу ч өөрчлөхгүй)"}: ${path.basename(file)} → MySQL`);
  for (const p of plan) console.log(`  ${p.table.padEnd(22)} ${String(p.rows.length).padStart(5)} мөр`);
  if (!apply) return;

  await prisma.$transaction(
    async (tx) => {
      for (const p of plan) {
        if (!p.rows.length) continue;
        const cols = p.cols;
        const placeholders = `(${cols.map(() => "?").join(", ")})`;
        for (const r of p.rows) {
          const values = cols.map((c) => (p.table === "employees" && c === "managerId" ? null : convert(r[c], p.types.get(c)!)));
          await tx.$executeRawUnsafe(`INSERT INTO \`${p.table}\` (${cols.map((c) => `\`${c}\``).join(", ")}) VALUES ${placeholders}`, ...values);
        }
        if (p.table === "notifications") {
          // Older rows had no history group: give each its own, so it still appears in history.
          await tx.$executeRawUnsafe("UPDATE `notifications` SET `batchId` = CONCAT('LEGACY:', `id`) WHERE `batchId` IS NULL");
        }
        if (p.table === "employees") {
          // Self references after every employee exists.
          for (const r of p.rows.filter((x) => x.managerId)) await tx.$executeRawUnsafe("UPDATE `employees` SET `managerId` = ? WHERE `id` = ?", r.managerId, r.id);
        }
      }
    },
    { timeout: 120_000 },
  );
  console.log("Амжилттай хууллаа. Сесс хуулаагүй тул бүх хэрэглэгч дахин нэвтэрнэ.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
