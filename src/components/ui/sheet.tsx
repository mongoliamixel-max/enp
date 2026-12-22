"use client";
import { useCallback, useId, useMemo, useRef } from "react";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { SheetContext } from "@/components/ui/action-form";

/** Bottom sheet on phones, centred dialog on larger screens (native <dialog>). */
export function Sheet({
  trigger,
  triggerVariant = "outline",
  triggerSize = "default",
  triggerClassName,
  title,
  description,
  children,
}: {
  trigger: React.ReactNode;
  triggerVariant?: ButtonVariant;
  triggerSize?: ButtonSize;
  triggerClassName?: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const close = useCallback(() => ref.current?.close(), []);
  const ctx = useMemo(() => ({ close }), [close]);
  return (
    <>
      <Button variant={triggerVariant} size={triggerSize} className={triggerClassName} onClick={() => ref.current?.showModal()}>
        {trigger}
      </Button>
      <dialog
        ref={ref}
        className="sheet"
        aria-labelledby={`${id}-t`}
        onClick={(e) => {
          if (e.target === ref.current) close();
        }}
      >
        <div className="pb-safe">
          <div className="px-5 pb-5 pt-3">
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-border sm:hidden" aria-hidden />
            <h2 id={`${id}-t`} className="text-lg font-bold">
              {title}
            </h2>
            {description && <p className="mt-1 text-[15px] text-muted-foreground">{description}</p>}
            <div className="mt-4">
              <SheetContext.Provider value={ctx}>{children}</SheetContext.Provider>
            </div>
            <Button variant="ghost" className="mt-2 w-full" onClick={close}>
              Буцах
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
