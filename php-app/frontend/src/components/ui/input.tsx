import { cn } from "@/lib/utils";

const field =
  "w-full rounded-[var(--radius-md)] border border-input bg-white px-4 text-base text-foreground placeholder:text-[#8a8a8a] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-muted";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(field, "min-h-12", className)} {...props} />;
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea className={cn(field, "min-h-28 py-3", className)} {...props} />;
}

export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(field, "min-h-12 appearance-auto pr-8", className)} {...props} />;
}

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("mb-1.5 block text-[15px] font-semibold text-foreground", className)} {...props} />;
}

export function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="mt-1.5 text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}
