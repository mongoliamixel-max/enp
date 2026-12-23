// Shared presentational pieces of the sales analytics module (server components).
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatAmount, formatQty } from "@/server/btgt/numbers";
import { SOURCE_LABELS, type ChannelSource } from "@/server/btgt/classify";
import { cn } from "@/lib/utils";

export const BASE = "/management/sales-analytics";

export const money = (v: number | null | undefined) => (v == null ? "—" : `${formatAmount(v)}₮`);
export const qty = (v: number | null | undefined) => (v == null ? "—" : formatQty(v));

export function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warning" }) {
  return (
    <Card className="p-2.5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-[18px] font-bold tabular-nums leading-tight", tone === "warning" && "text-warning")}>{value}</p>
      {hint && <p className="mt-1 text-[13px] text-muted-foreground">{hint}</p>}
    </Card>
  );
}

export function SourceBadge({ source }: { source: ChannelSource | string }) {
  const s = (source in SOURCE_LABELS ? source : "NONE") as ChannelSource;
  return <Badge variant={s === "CUSTOMER" ? "primary" : s === "REPRESENTATIVE" ? "default" : "outline"}>{SOURCE_LABELS[s]}</Badge>;
}

/**
 * One-series horizontal bar list (magnitude). Bars use the primary colour,
 * values are printed in text colour, and the exact value is in the hover
 * title; the surrounding page always has a table with the same numbers.
 */
export function BarList({ rows, format = money, empty = "Өгөгдөл алга" }: { rows: { key: string; label: string; value: number; href?: string }[]; format?: (v: number) => string; empty?: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length || max <= 0) return <p className="py-3 text-center text-[15px] text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-1">
      {rows.map((r) => {
        const label = r.href ? (
          <Link href={r.href} className="truncate font-medium hover:underline">
            {r.label}
          </Link>
        ) : (
          <span className="truncate font-medium">{r.label}</span>
        );
        return (
          <li key={r.key} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-[14px] sm:grid-cols-[minmax(0,14rem)_1fr_auto]" title={`${r.label}: ${format(r.value)}`}>
            {label}
            <span className="h-3 rounded-r-[4px] bg-muted">
              <span className="block h-3 rounded-r-[4px] bg-primary" style={{ width: `${Math.max(1, (r.value / max) * 100)}%` }} />
            </span>
            <span className="tabular-nums text-muted-foreground">{format(r.value)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Vertical bars over time (one series). Labels are thinned so they never collide. */
export function TrendBars({ rows, format = money }: { rows: { key: string; value: number }[]; format?: (v: number) => string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length || max <= 0) return <p className="py-3 text-center text-[15px] text-muted-foreground">Өгөгдөл алга</p>;
  const every = Math.max(1, Math.ceil(rows.length / 5));
  return (
    <div className="overflow-x-auto">
      <div style={{ minWidth: rows.length * 5 }}>
      <div className="flex h-28 items-end gap-[2px]" role="img" aria-label={`Хамгийн их: ${format(max)}`}>
        {rows.map((r) => (
          <div key={r.key} className="group relative flex h-full min-w-0 flex-1 items-end" title={`${r.key}: ${format(r.value)}`}>
            <div className="w-full rounded-t-[4px] bg-primary group-hover:bg-primary-hover" style={{ height: `${Math.max(1, (r.value / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        {rows.filter((_, i) => i === rows.length - 1 || (i % every === 0 && i + every <= rows.length)).map(r => (
          <span key={r.key}>{r.key}</span>
        ))}
      </div>
      <p className="mt-1 text-right text-[12px] text-muted-foreground">Дээд утга: {format(max)}</p>
      </div>
    </div>
  );
}
