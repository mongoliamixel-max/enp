import { execSync } from "child_process";

// Applies migrations (non-destructive) to the separate test database named by
// TEST_DATABASE_URL (vitest.config.ts refuses names that do not end in _test).
// The development database is never touched.
export default function setup() {
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
  });
}
