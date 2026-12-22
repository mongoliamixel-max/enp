import Link from "next/link";
import { cn } from "@/lib/utils";

// shadcn/ui-style data table primitives. The wrapper scrolls horizontally only
// on desktop widths that are still too narrow; on phones pages show cards.
export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-white">
      <table className={cn("w-full border-collapse text-left text-[15px]", className)} {...props} />
    </div>
  );
}
export const THead = (p: React.HTMLAttributes<HTMLTableSectionElement>) => <thead className="border-b border-border bg-muted/60 text-sm text-muted-foreground" {...p} />;
export const TBody = (p: React.HTMLAttributes<HTMLTableSectionElement>) => <tbody className="divide-y divide-border" {...p} />;
export const TR = ({ className, ...p }: React.HTMLAttributes<HTMLTableRowElement>) => <tr className={cn("align-top", className)} {...p} />;
export const TH = ({ className, ...p }: React.ThHTMLAttributes<HTMLTableCellElement>) => <th scope="col" className={cn("px-4 py-3 font-semibold whitespace-nowrap", className)} {...p} />;
export const TD = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => <td className={cn("px-4 py-3", className)} {...p} />;

/** Server-side pagination links (?page=N, keeping the other query parameters). */
export function Pagination({ page, pages, total, base }: { page: number; pages: number; total: number; base: string }) {
  if (pages <= 1) return <p className="mt-3 text-sm text-muted-foreground">Нийт {total}</p>;
  const href = (p: number) => `${base}${base.includes("?") ? "&" : "?"}page=${p}`;
  const btn = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-[var(--radius-md)] border border-border bg-white px-3 text-[15px] font-semibold";
  return (
    <nav aria-label="Хуудаслалт" className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        Нийт {total} · {page}/{pages} хуудас
      </p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link className={btn} href={href(page - 1)}>
            Өмнөх
          </Link>
        ) : (
          <span className={cn(btn, "opacity-40")} aria-disabled>
            Өмнөх
          </span>
        )}
        {page < pages ? (
          <Link className={btn} href={href(page + 1)}>
            Дараах
          </Link>
        ) : (
          <span className={cn(btn, "opacity-40")} aria-disabled>
            Дараах
          </span>
        )}
      </div>
    </nav>
  );
}

/** Parse ?page safely. */
export function pageOf(v: string | undefined, pages = Infinity) {
  const n = parseInt(v ?? "1", 10);
  return Math.max(1, Math.min(Number.isFinite(n) ? n : 1, Math.max(1, pages)));
}
