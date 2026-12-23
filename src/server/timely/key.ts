import { readFileSync } from "node:fs";
import { join } from "node:path";

// Runtime only. The local key is never imported into the bundle or used in tests.
export function readTimelyKey() {
  if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
    try {
      const raw = readFileSync(join(process.cwd(), "timely.local.json"), "utf8");
      const value = JSON.parse(raw.replace(/^\uFEFF/, ""))?.apiKey;
      return { apiKey: typeof value === "string" ? value.trim() : "", keySource: "file" as const };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        // Never expose parse errors or silently use a different account.
        return { apiKey: "", keySource: "invalid" as const };
      }
    }
  }
  return { apiKey: process.env.TIMELY_API_KEY?.trim() || "", keySource: "env" as const };
}
