// Client-safe copies of the display helpers in src/server/btgt/numbers.ts.
export function num(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") return Number(v) || 0;
  return Number(v) || 0;
}

/** "102 400" (thin grouping, no decimals unless needed). */
export function formatAmount(v: unknown, digits = 0): string {
  const n = num(v);
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits }).replace(/,/g, " ");
}

export function formatQty(v: unknown): string {
  return formatAmount(v, 3);
}
