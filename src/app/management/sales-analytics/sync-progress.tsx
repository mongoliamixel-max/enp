"use client";
// Live progress of a running BTGT sync job. Polls a read-only server action
// every 5 s while the job is active (paused when the tab is hidden) and
// refreshes the page once it finishes.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { JobProgress } from "@/server/btgt/sync";
import { formatSyncTimestamp } from "@/lib/format";
import { Badge } from "@/components/ui/badge";

const STATUS: Record<string, { label: string; variant: "default" | "primary" | "success" | "warning" | "destructive" | "outline" }> = {
  PENDING: { label: "Хүлээгдэж буй", variant: "outline" },
  RUNNING: { label: "Татаж байна", variant: "primary" },
  COMPLETED: { label: "Дууссан", variant: "success" },
  PARTIAL: { label: "Хэсэгчлэн", variant: "warning" },
  FAILED: { label: "Амжилтгүй", variant: "destructive" },
  CANCELLED: { label: "Цуцалсан", variant: "default" },
};

export const STAGES: Record<string, string> = {
  QUEUED: "Дараалалд",
  SHIPMENTS: "Ачилтын жагсаалт татаж байна",
  ORDERS: "Ачилтын захиалгууд татаж байна",
  INVOICES: "Падаан татаж байна",
  DONE: "Дууссан",
};

export function JobStatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, variant: "default" as const };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-base font-semibold tabular-nums">{value}</p>
    </div>
  );
}

export function SyncProgress({ initial, poll }: { initial: JobProgress; poll: (id: string) => Promise<JobProgress | null> }) {
  const [p, setP] = useState(initial);
  const router = useRouter();
  const active = p.status === "PENDING" || p.status === "RUNNING";
  const busy = useRef(false);

  useEffect(() => setP(initial), [initial]);

  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => {
      if (document.hidden || busy.current) return;
      busy.current = true;
      try {
        const next = await poll(p.id);
        if (next) {
          setP(next);
          if (next.status !== "PENDING" && next.status !== "RUNNING") router.refresh();
        }
      } finally {
        busy.current = false;
      }
    }, 5000);
    return () => clearInterval(t);
  }, [active, p.id, poll, router]);

  return (
    <div aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <JobStatusBadge status={p.status} />
        <span className="text-sm font-semibold">{STAGES[p.stage] ?? p.stage}</span>
        <span className="text-sm text-muted-foreground">
          {p.dateFrom} — {p.dateTo} · {p.mode === "AUTO" ? "автомат" : "гараар"}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Таталтын явц">
        <div className="h-1.5 rounded-full bg-primary transition-[width]" style={{ width: `${p.percent}%` }} />
      </div>
      <p className="mt-0.5 text-right text-xs tabular-nums text-muted-foreground">{p.percent}%</p>
      <div className="mt-1 grid grid-cols-3 gap-2 md:grid-cols-6">
        <Stat label="Нийт ачилт" value={p.shipmentsTotal} />
        <Stat label="Татсан ачилт" value={p.shipmentsDone} />
        <Stat label="Олдсон падаан" value={p.ordersFound} />
        <Stat label="Татсан падаан" value={p.ordersDone} />
        <Stat label="Алдаатай падаан" value={p.ordersFailed} />
        <Stat label="Үлдсэн ажил" value={p.remaining} />
      </div>
      {p.lastError && <p className="mt-2 rounded-[var(--radius-md)] bg-destructive-soft px-3 py-2 text-sm text-destructive">{p.lastError}</p>}
      <p className="mt-1 text-xs text-muted-foreground">Сүүлд шинэчилсэн: <time dateTime={p.updatedAt}>{formatSyncTimestamp(p.updatedAt)}</time></p>
    </div>
  );
}
