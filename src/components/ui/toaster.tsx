"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FLASH_MESSAGES } from "@/lib/flash";

/** Short success messages: from <ActionForm> events and from ?ok=<code> after a redirect. */
export function Toaster() {
  const [msg, setMsg] = useState<string | null>(null);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const on = (e: Event) => setMsg((e as CustomEvent<string>).detail);
    window.addEventListener("mixel-toast", on);
    return () => window.removeEventListener("mixel-toast", on);
  }, []);

  useEffect(() => {
    const code = params.get("ok");
    if (code && FLASH_MESSAGES[code]) {
      setMsg(FLASH_MESSAGES[code]);
      const rest = new URLSearchParams(params);
      rest.delete("ok");
      router.replace(rest.size ? `${pathname}?${rest}` : pathname, { scroll: false });
    }
  }, [params, pathname, router]);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(t);
  }, [msg]);

  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(84px+env(safe-area-inset-bottom))] z-50 flex justify-center px-4">
      {msg && <div className="pointer-events-auto max-w-md rounded-[var(--radius-md)] bg-foreground px-4 py-3 text-[15px] font-medium text-white shadow-lg">{msg}</div>}
    </div>
  );
}
