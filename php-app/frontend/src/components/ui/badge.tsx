import { cn } from "@/lib/utils";

export type BadgeVariant = "default" | "primary" | "success" | "warning" | "destructive" | "outline";

export function Badge({ variant = "default", className, ...props }: React.HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap",
        variant === "default" && "bg-muted text-foreground",
        variant === "primary" && "bg-primary-soft text-primary",
        variant === "success" && "bg-success-soft text-success",
        variant === "warning" && "bg-warning-soft text-warning",
        variant === "destructive" && "bg-destructive-soft text-destructive",
        variant === "outline" && "border border-border text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
