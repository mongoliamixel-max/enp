import Link from "next/link";

export function PageHeader({ title, back, action, subtitle }: { title: string; back?: string; action?: React.ReactNode; subtitle?: string }) {
  return (
    <div className="mb-3">
      {back && (
        <Link href={back} className="-ml-2 mb-1 inline-flex min-h-11 md:min-h-8 items-center gap-1 rounded-[8px] px-2 text-[13px] font-semibold text-muted-foreground hover:bg-white">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m15 18-6-6 6-6" />
          </svg>
          Буцах
        </Link>
      )}
      {/* The action moves under the title when both do not fit on one line (phones). */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-xl font-bold leading-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-[13px] text-muted-foreground">{subtitle}</p>}
        </div>
        {action}
      </div>
    </div>
  );
}
