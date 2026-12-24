// Client copies of the pure helpers in the old src/server/settings.ts (settings
// values arrive from GET /api/management/* as strings).
export function intSetting(v: string | undefined, dflt: number, min: number, max: number) {
  const n = parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

/** A JSON array of strings, or [] for anything else. */
export function jsonList(v: string | null | undefined): string[] {
  if (!v) return [];
  try {
    const x = JSON.parse(v);
    return Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : [];
  } catch {
    return [];
  }
}
