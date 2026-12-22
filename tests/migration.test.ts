// Existing data preservation: build a database at the previous (chatbot)
// schema, fill it with legacy rows, apply the Mixel To-Do migration and check
// that nothing was lost and roles/statuses were remapped.
import { afterAll, describe, expect, it } from "vitest";
import { execSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { PrismaClient } from "@prisma/client";

const root = process.cwd();
const tmp = path.join(os.tmpdir(), `mixel-mig-${crypto.randomUUID()}`);
const dbFile = path.join(tmp, "legacy.db").replace(/\\/g, "/");
const url = `file:${dbFile}`;
const migrations = fs.readdirSync(path.join(root, "prisma/migrations")).filter((d) => /^\d+_/.test(d)).sort();
const MIXEL = "20261222090000_mixel_todo";

function deploy() {
  execSync(`npx prisma migrate deploy --schema "${path.join(tmp, "schema.prisma")}"`, { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
}

let db: PrismaClient | null = null;
afterAll(async () => {
  await db?.$disconnect();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("Одоо байгаа өгөгдөл хадгалагдана (migration)", () => {
  it("хуучин мөрүүдийг устгахгүй, эрх/төлөвийг шинэ загварт хөрвүүлнэ", async () => {
    fs.mkdirSync(path.join(tmp, "migrations"), { recursive: true });
    fs.copyFileSync(path.join(root, "prisma/schema.prisma"), path.join(tmp, "schema.prisma"));
    fs.copyFileSync(path.join(root, "prisma/migrations/migration_lock.toml"), path.join(tmp, "migrations/migration_lock.toml"));
    for (const m of migrations.filter((m) => m < MIXEL)) fs.cpSync(path.join(root, "prisma/migrations", m), path.join(tmp, "migrations", m), { recursive: true });
    deploy();

    db = new PrismaClient({ datasources: { db: { url } } });
    const now = Date.now();
    const x = (sql: string) => db!.$executeRawUnsafe(sql);
    await x(`INSERT INTO roles (id, code, name) VALUES ('r1','SUPER_ADMIN','SA'),('r2','DIRECTOR','D'),('r3','HR','HR'),('r4','EMPLOYEE','E'),('r5','FINANCE','F')`);
    await x(`INSERT INTO departments (id, name, code, createdAt) VALUES ('d1','Борлуулалт','SALES',${now}),('d2','Санхүү','FIN',${now})`);
    await x(`INSERT INTO employees (id, employeeCode, fullName, departmentId, passwordHash, email, createdAt, updatedAt) VALUES
      ('e1','C1','Админ','d1','$2a$hash','admin@x.test',${now},${now}),
      ('e2','C2','Хүний нөөц','d2',NULL,NULL,${now},${now}),
      ('e3','C3','Ажилтан','d1',NULL,NULL,${now},${now})`);
    await x(`INSERT INTO employee_roles (employeeId, roleId, createdAt) VALUES ('e1','r1',${now}),('e1','r2',${now}),('e2','r3',${now}),('e3','r4',${now}),('e3','r5',${now})`);
    await x(`INSERT INTO tasks (id, code, title, creatorId, deadline, status, createdAt, updatedAt) VALUES ('t1','T-1','Хуучин ажил','e1',${now + 86400000},'OPEN',${now},${now})`);
    await x(`INSERT INTO task_assignees (id, taskId, employeeId, status, createdAt) VALUES ('a1','t1','e3','PENDING',${now}),('a2','t1','e2','REJECTED',${now})`);
    await x(`INSERT INTO requests (id, code, type, body, requesterId, recipientId, status, createdAt, updatedAt) VALUES ('q1','R-1','GENERAL','Хуучин хүсэлт','e3','e1','APPROVED',${now},${now})`);
    await x(`INSERT INTO messages (id, code, body, senderId, createdAt) VALUES ('m1','M-1','Мессеж','e1',${now})`);
    await x(`INSERT INTO viber_accounts (id, subscriberId, isSimulated, subscribed, employeeId, createdAt, updatedAt) VALUES ('v1','SIM-1',1,1,'e3',${now},${now})`);
    await x(`INSERT INTO audit_logs (id, action, entityType, createdAt) VALUES ('l1','OLD','X',${now})`);

    fs.cpSync(path.join(root, "prisma/migrations", MIXEL), path.join(tmp, "migrations", MIXEL), { recursive: true });
    deploy();

    const q = async <T,>(sql: string) => JSON.parse(JSON.stringify(await db!.$queryRawUnsafe(sql), (_k, v) => (typeof v === "bigint" ? Number(v) : v))) as T;
    expect(await q(`SELECT COUNT(*) c FROM employees`)).toEqual([{ c: 3 }]);
    expect(await q(`SELECT COUNT(*) c FROM messages`)).toEqual([{ c: 1 }]);
    expect(await q(`SELECT COUNT(*) c FROM viber_accounts`)).toEqual([{ c: 1 }]);
    expect(await q(`SELECT COUNT(*) c FROM audit_logs WHERE id='l1'`)).toEqual([{ c: 1 }]);
    expect(await q(`SELECT code FROM roles ORDER BY code`)).toEqual([{ code: "EMPLOYEE" }, { code: "MANAGER" }, { code: "SYSTEM_ADMIN" }]);
    const roles = await q<{ employeeId: string; code: string }[]>(`SELECT er.employeeId, r.code FROM employee_roles er JOIN roles r ON r.id = er.roleId ORDER BY er.employeeId, r.code`);
    expect(roles).toEqual([
      { employeeId: "e1", code: "EMPLOYEE" },
      { employeeId: "e1", code: "MANAGER" },
      { employeeId: "e1", code: "SYSTEM_ADMIN" },
      { employeeId: "e2", code: "EMPLOYEE" },
      { employeeId: "e2", code: "MANAGER" },
      { employeeId: "e3", code: "EMPLOYEE" },
    ]);
    expect(await q(`SELECT departmentId FROM manager_scopes WHERE employeeId='e1' ORDER BY departmentId`)).toEqual([{ departmentId: "d1" }, { departmentId: "d2" }]);
    expect(await q(`SELECT departmentId FROM manager_scopes WHERE employeeId='e2'`)).toEqual([{ departmentId: "d2" }]);
    expect(await q(`SELECT status FROM tasks`)).toEqual([{ status: "ACTIVE" }]);
    expect(await q(`SELECT id, status, dueAt IS NOT NULL AS due FROM task_assignees ORDER BY id`)).toEqual([
      { id: "a1", status: "NEW", due: 1 },
      { id: "a2", status: "CANCELLED", due: 1 },
    ]);
    expect(await q(`SELECT type, status, body FROM requests`)).toEqual([{ type: "ISSUE", status: "APPROVED", body: "Хуучин хүсэлт" }]);
    expect(await q(`SELECT activatedAt IS NOT NULL AS act FROM employees WHERE id='e1'`)).toEqual([{ act: 1 }]);
  }, 120_000);
});
