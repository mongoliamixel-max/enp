// Scheduler entry point for cPanel Cron Jobs (and local manual runs).
//
//   npm run jobs:run              # one full run (what cron executes)
//   npm run jobs:run -- --dry-run # calculate only: writes nothing, sends nothing
//
// Reads .env from the application folder (scripts/load-env.ts). Prints only
// counts and statuses — never secrets or employee names. Exit codes:
//   0 success / another run already in progress (LOCKED), 1 failure.
import "./load-env";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const { runJobs, pruneJobRuns } = await import("../src/server/scheduler");
  const { ensureReferenceData } = await import("../src/server/reference-data");
  const { prisma } = await import("../src/server/db");
  const started = Date.now();
  try {
    await ensureReferenceData();
    const r = await runJobs({ trigger: process.env.MIXEL_JOB_TRIGGER === "MANUAL" || dryRun ? "MANUAL" : "CRON", dryRun });
    if (!dryRun) await pruneJobRuns();
    const line = `[${new Date().toISOString()}] jobs ${dryRun ? "DRY-RUN " : ""}${r.status} (${Date.now() - started} ms)`;
    console.log(line);
    for (const [name, value] of Object.entries(r.steps)) console.log(`  ${name}: ${JSON.stringify(value)}`);
    process.exitCode = r.status === "FAILED" ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(`[${new Date().toISOString()}] jobs FAILED:`, e instanceof Error ? e.message : e);
  process.exit(1);
});
