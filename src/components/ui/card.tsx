import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[var(--radius-lg)] border border-border bg-white", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4", className)} {...props} />;
}

export function SectionTitle({ children, action, count }: { children: React.ReactNode; action?: React.ReactNode; count?: number }) {
  return (
    <div className="mb-2 mt-6 flex min-h-11 items-center justify-between gap-3 first:mt-0">
      <h2 className="text-[17px] font-bold">
        {children}
        {count !== undefined && <span className="ml-2 font-semibold text-muted-foreground">{count}</span>}
      </h2>
      {action}
    </div>
  );
}
