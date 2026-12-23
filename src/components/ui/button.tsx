import Link from "next/link";
import { cn } from "@/lib/utils";

// shadcn/ui-style button. Keep larger tap targets on phones.
export type ButtonVariant = "default" | "secondary" | "outline" | "ghost" | "destructive" | "link";
export type ButtonSize = "default" | "sm" | "lg" | "icon";

export function buttonVariants({ variant = "default", size = "default", className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-[var(--radius-md)] font-semibold whitespace-nowrap select-none transition-colors disabled:pointer-events-none disabled:opacity-50",
    variant === "default" && "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-hover",
    variant === "secondary" && "bg-muted text-foreground hover:bg-[#ebebeb]",
    variant === "outline" && "border border-border bg-white text-foreground hover:bg-muted",
    variant === "ghost" && "text-foreground hover:bg-muted",
    variant === "destructive" && "bg-destructive text-white hover:opacity-90",
    variant === "link" && "text-primary underline-offset-4 hover:underline",
    size === "default" && "min-h-11 px-4 text-sm md:min-h-10",
    size === "sm" && "min-h-11 px-3 text-sm md:min-h-9 md:text-[13px]",
    size === "lg" && "min-h-14 px-6 text-lg",
    size === "icon" && "h-11 w-11",
    className,
  );
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize };

export function Button({ variant, size, className, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={buttonVariants({ variant, size, className })} {...props} />;
}

type LinkButtonProps = React.ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize };

export function LinkButton({ variant, size, className, ...props }: LinkButtonProps) {
  return <Link className={buttonVariants({ variant, size, className })} {...props} />;
}
