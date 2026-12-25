import { defineConfig } from "vitest/config";
import path from "path";

// Tests need a SEPARATE, empty MySQL/MariaDB database whose name ends in
// "_test" (for example mixel_todo_test). Its rows are wiped between tests, so
// it must never be the development or production database.
//   PowerShell:  $env:TEST_DATABASE_URL="mysql://USER:PASSWORD@127.0.0.1:3306/mixel_todo_test"
const testUrl = process.env.TEST_DATABASE_URL ?? "";
if (!/^mysql:\/\/.+\/[A-Za-z0-9_]+_test(\?.*)?$/.test(testUrl)) {
  throw new Error('TEST_DATABASE_URL тохируулна уу: нэр нь "_test"-ээр төгссөн тусдаа MySQL сан (жишээ: mysql://user:pass@127.0.0.1:3306/mixel_todo_test).');
}

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"], // php-app/frontend has its own test setup
    globalSetup: ["./tests/global-setup.ts"],
    env: {
      DATABASE_URL: testUrl,
      SCHEDULER_ENABLED: "false",
      BTGT_LOGIN_URL: "",
      BTGT_USERNAME_FIELD: "",
      BTGT_PASSWORD_FIELD: "",
      BTGT_LOGIN_MODE: "",
      BTGT_LOGIN_PAGE_URL: "",
      TIMELY_API_KEY: "",
      TIMELY_NOTIFICATIONS_ENABLED: "false",
      TIMELY_EMPLOYEE_SYNC_ENABLED: "false",
      TIMELY_AUTOMATION_ENABLED: "false",
      TIMELY_MOCK: "",
      SHOW_TEST_ACCOUNTS: "",
      APP_ENV: "test",
      TZ: "Asia/Ulaanbaatar",
      APP_SECRET: "test-secret-test-secret-test-secret-0123",
    },
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
