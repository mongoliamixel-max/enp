// Builds database/database.sql from prisma/migrations (npm run db:sql).
//
// The file is meant for a fresh, EMPTY database created in cPanel
// (MySQL Database Wizard) and imported with phpMyAdmin. It contains:
//   1. every Prisma migration, in order (tables, indexes, foreign keys and the
//      default configuration rows — roles and DISABLED automation rules);
//   2. the `_prisma_migrations` table with one row per migration, so a later
//      `npx prisma migrate deploy` sees the baseline as already applied and
//      only runs NEW migrations (no "table already exists" errors).
// It never contains CREATE DATABASE / CREATE USER / DROP statements, people,
// passwords, API keys or company data.
import crypto from "crypto";
import fs from "fs";
import path from "path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const migDir = path.join(root, "prisma", "migrations");
const outDir = path.join(root, "database");
const outFile = path.join(outDir, "database.sql");

const migrations = fs
  .readdirSync(migDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && /^\d{14}_/.test(d.name))
  .map((d) => d.name)
  .sort();
if (!migrations.length) throw new Error("No migrations found in prisma/migrations");

// Deterministic id per migration so the file is identical on every rebuild.
const idFor = (name) => {
  const h = crypto.createHash("sha256").update(`mixel-migration:${name}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const forbidden = /\b(CREATE\s+DATABASE|DROP\s+DATABASE|CREATE\s+USER|DROP\s+USER|GRANT\s|DROP\s+TABLE)\b/i;

const parts = [];
parts.push(`-- =====================================================================
-- Mixel To-Do — MySQL / MariaDB өгөгдлийн сангийн анхны бүтэц
-- Үүсгэсэн: npm run db:sql  (prisma/migrations-аас автоматаар)
--
-- ХЭРЭГЛЭХ:
--   1. cPanel → MySQL Database Wizard: шинэ өгөгдлийн сан ба хэрэглэгч үүсгэнэ.
--   2. phpMyAdmin → тухайн (ХООСОН) сангаа сонгоно → Import → энэ файл.
--   3. .env дотор DATABASE_URL-ийг тохируулна.
--
-- Энэ файлд: хүснэгт, индекс, гадаад түлхүүр, үүргүүд (roles) ба
-- ИДЭВХГҮЙ автоматжуулалтын тохиргоо л байна. Ажилтан, нууц үг, API
-- түлхүүр, байгууллагын мэдээлэл БАЙХГҮЙ.
-- CREATE DATABASE / CREATE USER / DROP комманд агуулаагүй.
-- Шаардлага: MySQL 8.0+ эсвэл MariaDB 10.6+, utf8mb4, InnoDB.
-- =====================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
`);

const rows = [];
for (const name of migrations) {
  const file = path.join(migDir, name, "migration.sql");
  const sql = fs.readFileSync(file, "utf8");
  if (forbidden.test(sql)) throw new Error(`${name}: contains a destructive or account statement; refusing to build database.sql`);
  const checksum = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  rows.push({ id: idFor(name), name, checksum });
  parts.push(`\n-- ---------------------------------------------------------------------\n-- Migration: ${name}\n-- ---------------------------------------------------------------------\n${sql.trim()}\n`);
}

parts.push(`
-- ---------------------------------------------------------------------
-- Prisma migration baseline: the migrations above are recorded as applied,
-- so \`npx prisma migrate deploy\` will only run migrations added later.
-- ---------------------------------------------------------------------
CREATE TABLE \`_prisma_migrations\` (
    \`id\` VARCHAR(36) NOT NULL,
    \`checksum\` VARCHAR(64) NOT NULL,
    \`finished_at\` DATETIME(3) NULL,
    \`migration_name\` VARCHAR(255) NOT NULL,
    \`logs\` TEXT NULL,
    \`rolled_back_at\` DATETIME(3) NULL,
    \`started_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`applied_steps_count\` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO \`_prisma_migrations\` (\`id\`, \`checksum\`, \`finished_at\`, \`migration_name\`, \`logs\`, \`rolled_back_at\`, \`started_at\`, \`applied_steps_count\`) VALUES
${rows.map((r) => `    ('${r.id}', '${r.checksum}', CURRENT_TIMESTAMP(3), '${r.name}', NULL, NULL, CURRENT_TIMESTAMP(3), 1)`).join(",\n")};
`);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, parts.join(""), "utf8");
console.log(`database/database.sql: ${migrations.length} migration(s) → ${fs.statSync(outFile).size} bytes`);
