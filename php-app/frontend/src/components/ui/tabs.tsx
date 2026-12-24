import Link from "next/link";
import { cn } from "@/lib/utils";

/** Segmented control built from links (works without JavaScript). */
export function Tabs({ items, active, label }: { items: { key: string; label: string; href: string; count?: number }[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="mb-2.5 flex gap-1 no-scrollbar overflow-x-auto rounded-[var(--radius-md)] bg-white p-1 border border-border">
      {items.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === active ? "page" : undefined}
          className={cn(
            "flex min-h-11 md:min-h-9 flex-1 items-center justify-center gap-1.5 rounded-[8px] px-2.5 text-[13px] font-semibold whitespace-nowrap",
            t.key === active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
          )}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && (
            <span className={cn("rounded-full px-1.5 text-[12px]", t.key === active ? "bg-white/25" : "bg-muted text-foreground")}>{t.count}</span>
          )}
        </Link>
      ))}
    </nav>
  );
}
