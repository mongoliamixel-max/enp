import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    globalSetup: ["./tests/global-setup.ts"],
    env: {
      DATABASE_URL: "file:./test.db",
      SCHEDULER_ENABLED: "false",
      TIMELY_API_KEY: "",
      TIMELY_NOTIFICATIONS_ENABLED: "false",
      TIMELY_EMPLOYEE_SYNC_ENABLED: "false",
      APP_SECRET: "test-secret-test-secret-test-secret-0123",
    },
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
