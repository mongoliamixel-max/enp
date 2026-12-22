// Fixed-window in-memory rate limiter (per server process). Good enough for a
// single-instance deployment; behind several instances use a shared store.
const buckets = new Map<string, { count: number; reset: number }>();

/** Returns true if the call is allowed; false once `limit` calls happened in the window. */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const b = buckets.get(key);
  if (!b || b.reset <= now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    if (buckets.size > 10_000) {
      for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
    }
    return true;
  }
  if (b.count >= limit) return false;
  b.count++;
  return true;
}

export function resetRateLimits() {
  buckets.clear();
}
