export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateEnv } = await import("./server/env");
    const issues = validateEnv();
    for (const i of issues) console[i.level === "error" ? "error" : "warn"](`[env] ${i.level.toUpperCase()}: ${i.message}`);
    if (issues.some((i) => i.level === "error") && process.env.NODE_ENV === "production") {
      throw new Error("Environment validation failed — see [env] messages above.");
    }
    try {
      const { ensureReferenceData } = await import("./server/reference-data");
      await ensureReferenceData();
    } catch (e) {
      console.error("[startup] reference data", e instanceof Error ? e.message : e);
    }
    const { startScheduler } = await import("./server/scheduler");
    startScheduler();
  }
}
