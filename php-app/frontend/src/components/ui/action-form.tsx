"use client";
import { createContext, useContext, useEffect, useActionState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/lib/action-state";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const SheetContext = createContext<{ close: () => void } | null>(null);

export function toast(message: string) {
  window.dispatchEvent(new CustomEvent("mixel-toast", { detail: message }));
}

/**
 * A form bound to a server action. Errors appear under the form; a success
 * closes the surrounding bottom sheet (if any) and shows a short toast.
 */
export function ActionForm({
  action,
  children,
  className,
  showSuccessInline = false,
  id,
}: {
  action: (state: ActionState, fd: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  className?: string;
  showSuccessInline?: boolean;
  /** Lets inputs elsewhere on the page join this form (form="id"). */
  id?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  const sheet = useContext(SheetContext);
  useEffect(() => {
    if (state?.ok) {
      sheet?.close();
      if (!showSuccessInline) toast(state.message);
    }
  }, [state, sheet, showSuccessInline]);
  return (
    <form id={id} action={formAction} className={className}>
      {children}
      {state && !state.ok && (
        <p role="alert" className="mt-3 rounded-[var(--radius-md)] bg-destructive-soft px-4 py-3 text-[15px] text-destructive">
          {state.message}
        </p>
      )}
      {state?.ok && showSuccessInline && (
        <p role="status" className="mt-3 rounded-[var(--radius-md)] bg-success-soft px-4 py-3 text-[15px] text-success">
          {state.message}
        </p>
      )}
    </form>
  );
}

export function SubmitButton({
  children,
  pendingText = "Түр хүлээнэ үү…",
  variant,
  size,
  className,
  name,
  value,
  disabled,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  pendingText?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  name?: string;
  value?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} size={size} className={cn(className)} disabled={pending || disabled} aria-busy={pending} name={name} value={value}>
      {pending ? pendingText : children}
    </Button>
  );
}
