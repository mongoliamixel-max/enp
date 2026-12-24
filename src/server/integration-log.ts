import { prisma } from "@/server/db";
import { redact } from "@/server/env";

export type LogInput = {
  integration: "TIMELY" | "SYSTEM" | "BTGT" | "WEB_PUSH";
  operation: string;
  level: "INFO" | "WARN" | "ERROR";
  message: string;
  httpStatus?: number | null;
  durationMs?: number | null;
  details?: Record<string, unknown>;
};

/** Technical log of external calls. Secrets are redacted; no personal data; logging never throws. */
export async function logIntegration(input: LogInput) {
  try {
    await prisma.integrationLog.create({
      data: {
        integration: input.integration,
        operation: input.operation,
        level: input.level,
        message: redact(input.message).slice(0, 1000),
        httpStatus: input.httpStatus ?? null,
        durationMs: input.durationMs ?? null,
        details: input.details ? redact(JSON.stringify(input.details)).slice(0, 4000) : null,
      },
    });
  } catch (e) {
    console.error("[integration-log] failed to write log", e instanceof Error ? e.message : e);
  }
}
