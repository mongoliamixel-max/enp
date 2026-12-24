import { cn } from "@/lib/utils";

export function Alert({ variant = "info", className, ...props }: React.HTMLAttributes<HTMLDivElement> & { variant?: "info" | "success" | "warning" | "error" }) {
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn(
        "rounded-[var(--radius-md)] px-4 py-3 text-[15px]",
        variant === "info" && "bg-muted text-foreground",
        variant === "success" && "bg-success-soft text-success",
        variant === "warning" && "bg-warning-soft text-warning",
        variant === "error" && "bg-destructive-soft text-destructive",
        className,
      )}
      {...props}
    />
  );
}

export function EmptyState({ title, text, action }: { title: string; text?: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dashed border-border bg-white px-5 py-8 text-center">
      <p className="font-semibold">{title}</p>
      {text && <p className="mt-1 text-[15px] text-muted-foreground">{text}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
