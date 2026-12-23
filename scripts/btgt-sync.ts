// BTGT synchronisation for cPanel cron (short-lived, bounded batches).
//
//   npm run btgt:sync                                  # one batch of the active job (+auto job when due)
//   npm run btgt:sync -- --continue                    # drain the existing job until paused or finished
//   npm run btgt:sync -- --batches 3                   # up to 3 batches in this run
//   npm run btgt:sync -- --from 2026-12-01 --to 2026-12-07   # create a MANUAL job, then run a batch
//   npm run btgt:dry-run                               # show what would happen: no BTGT request, no writes
//
// `npm run jobs:run` already runs one BTGT batch per execution; this command is
// for a separate cron line or manual backfills. Prints counts only.
import "./load-env";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const { continueActiveSync, scheduledBtgtSync, runSyncBatch, createSyncJob, jobProgress } = await import("../src/server/btgt/sync");
  const { ensureReferenceData } = await import("../src/server/reference-data");
  const { prisma } = await import("../src/server/db");
  const stamp = () => `[${new Date().toISOString()}]`;
  try {
    await ensureReferenceData();
    if (dryRun) {
      console.log(`${stamp()} btgt DRY-RUN`, JSON.stringify(await scheduledBtgtSync(new Date(), { dryRun: true })));
      const active = await prisma.btgtSyncJob.findFirst({ where: { status: { in: ["PENDING", "RUNNING"] } } });
      if (active) console.log("  идэвхтэй:", JSON.stringify(await jobProgress(active.id)));
      return;
    }
    const from = arg("--from");
    const to = arg("--to");
    if (from && to) {
      const job = await createSyncJob({ from, to, mode: "MANUAL" });
      console.log(`${stamp()} ажил үүслээ ${job.id} (${from}..${to})`);
    }
    if (process.argv.includes("--continue")) {
      await continueActiveSync(await runSyncBatch());
      return;
    }
    const batches = Math.min(20, Math.max(1, parseInt(arg("--batches") ?? "1", 10) || 1));
    for (let i = 0; i < batches; i++) {
      const r = i === 0 ? await scheduledBtgtSync(new Date()) : await runSyncBatch();
      console.log(`${stamp()} btgt batch ${i + 1}:`, JSON.stringify(r));
      const status = (r as { status?: string; jobStatus?: string }).status;
      const jobStatus = (r as { jobStatus?: string }).jobStatus;
      if (!status || ["IDLE", "LOCKED", "DEFERRED", "STOPPED"].includes(status) || (jobStatus && jobStatus !== "RUNNING")) break;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(`[${new Date().toISOString()}] btgt:sync FAILED:`, e instanceof Error ? e.message : e);
  process.exit(1);
});
