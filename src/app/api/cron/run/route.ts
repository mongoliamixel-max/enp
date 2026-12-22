import crypto from "crypto";
import { NextResponse } from "next/server";
import { runScheduledJobs } from "@/server/scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// For external schedulers (e.g. when SCHEDULER_ENABLED=false on serverless hosting).
// Requires: Authorization: Bearer <CRON_SECRET> (at least 16 characters).
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = secret.length >= 16 && given.length === secret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const r = await runScheduledJobs();
  return NextResponse.json({ reminders: r.reminders, sync: r.sync, outbox: r.outbox });
}
