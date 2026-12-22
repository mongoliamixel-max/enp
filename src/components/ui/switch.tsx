"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * shadcn/ui-style Switch (role="switch"). Inside a <form> it submits
 * `name=on` when checked, like a checkbox, so server actions read it the same way.
 */
export function Switch({
  name,
  defaultChecked = false,
  checked: controlled,
  onCheckedChange,
  label,
  description,
  disabled,
  id,
}: {
  name?: string;
  defaultChecked?: boolean;
  checked?: boolean;
  onCheckedChange?: (v: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
}) {
  const [inner, setInner] = useState(defaultChecked);
  const on = controlled ?? inner;
  const toggle = () => {
    if (disabled) return;
    const v = !on;
    if (controlled === undefined) setInner(v);
    onCheckedChange?.(v);
  };
  return (
    <div className="flex min-h-11 items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold" id={id ? `${id}-label` : undefined}>
          {label}
        </span>
        {description && <span className="mt-0.5 block text-sm text-muted-foreground">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        id={id}
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={toggle}
        className={cn(
          "relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
          on ? "bg-primary" : "bg-[#c9c9c9]",
        )}
      >
        <span className={cn("inline-block h-6 w-6 rounded-full bg-white shadow transition-transform", on ? "translate-x-[22px]" : "translate-x-0.5")} />
      </button>
      {name && on && <input type="hidden" name={name} value="on" />}
    </div>
  );
}
