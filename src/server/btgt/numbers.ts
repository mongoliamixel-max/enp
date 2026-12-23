// Decimal-safe parsing of numbers shown in BTGT HTML ("102,400", "1 234.50 ₮",
// "12,5"). Returns canonical decimal strings so money is never a float.
import { Prisma } from "@prisma/client";

export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

/**
 * "102,400" -> "102400", "1 234.50₮" -> "1234.5", "12,5" -> "12.5", "-3" -> "-3".
 * Returns null for empty or non-numeric text.
 */
export function parseAmount(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let s = String(raw)
    .replace(/[\s\u00a0\u202f]/g, "")
    .replace(/₮|MNT|төг\.?|ш\.?$/gi, "")
    .trim();
  if (!s || s === "-" || s === "—") return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  }
  if (s.includes(",") && s.includes(".")) {
    // 1,234.50 -> commas are thousands separators
    s = s.replace(/,/g, "");
  } else if (s.includes(",")) {
    // 102,400 / 1,234,567 -> thousands; 12,5 -> decimal comma
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  }
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) return null;
  const d = D(s);
  return (negative && !d.isZero() ? d.negated() : d).toString();
}

/** Like parseAmount but 0 for empty cells (quantities). */
export function parseQty(raw: string | null | undefined): string {
  return parseAmount(raw) ?? "0";
}

export function sumDecimals(values: (string | Prisma.Decimal | null | undefined)[]): Prisma.Decimal {
  return values.reduce<Prisma.Decimal>((acc, v) => (v == null ? acc : acc.plus(v)), D(0));
}

/** Prisma raw query results (Decimal, bigint, number, string, null) -> number for display/Excel. */
export function num(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") return Number(v) || 0;
  if (typeof v === "object" && "toNumber" in (v as object)) return (v as Prisma.Decimal).toNumber();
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
