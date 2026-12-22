// database/database.sql — the file imported in phpMyAdmin — must stay safe
// and identical to the Prisma migrations.
import { describe, expect, it } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const root = process.cwd();
const sql = fs.readFileSync(path.join(root, "database/database.sql"), "utf8");

describe("database/database.sql", () => {
  it("устгах, сан/хэрэглэгч үүсгэх команд агуулахгүй", () => {
    const code = sql.replace(/^--.*$/gm, "");
    expect(code).not.toMatch(/\bDROP\s+(DATABASE|SCHEMA|TABLE|USER)\b/i);
    expect(code).not.toMatch(/\bCREATE\s+(DATABASE|SCHEMA|USER)\b/i);
    expect(code).not.toMatch(/\b(GRANT|TRUNCATE)\b/i);
    expect(code).not.toMatch(/\bUSE\s+`?\w+`?\s*;/i);
  });

  it("utf8mb4 + InnoDB; нууц түлхүүр, нууц үг, жинхэнэ ажилтан агуулахгүй", () => {
    expect(sql).toMatch(/SET NAMES utf8mb4/);
    const tables = [...sql.matchAll(/CREATE TABLE `(\w+)`[\s\S]*?\)\s*([^;]*);/g)];
    expect(tables.length).toBeGreaterThan(20);
    for (const [, name, tail] of tables) {
      if (name === "_prisma_migrations") continue;
      expect(tail, name).toMatch(/ENGINE=InnoDB/);
      expect(tail, name).toMatch(/utf8mb4/);
    }
    expect(sql).not.toMatch(/timely_sk_/i);
    expect(sql).not.toMatch(/\$2[aby]\$\d\d\$/); // bcrypt hashes
    expect(sql).not.toMatch(/INSERT INTO `employees`/);
  });

  it("одоогийн migration-уудтай таарч, baseline бичлэгтэй", () => {
    const dir = path.join(root, "prisma/migrations");
    const migrations = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "migration.sql")));
    expect(migrations.length).toBeGreaterThan(0);
    for (const m of migrations) {
      const body = fs.readFileSync(path.join(dir, m, "migration.sql"));
      const checksum = crypto.createHash("sha256").update(body).digest("hex");
      expect(sql, m).toContain(m);
      expect(sql, m).toContain(checksum);
    }
  });
});
