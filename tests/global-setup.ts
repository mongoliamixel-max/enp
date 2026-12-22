import { execSync } from "child_process";

// Applies migrations (non-destructive) to a separate test database,
// prisma/test.db. The development database (prisma/dev.db) is never touched;
// tests/helpers.ts clears rows only when DATABASE_URL points at test.db.
export default function setup() {
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: "file:./test.db" },
  });
}
