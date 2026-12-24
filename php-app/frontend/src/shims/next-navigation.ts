// Drop-in replacement for the parts of "next/navigation" the copied components
// use, implemented with react-router. Aliased in vite.config.ts so existing
// components keep `import { useRouter } from "next/navigation"` unchanged.
import { useLocation, useNavigate, useSearchParams as rrSearchParams } from "react-router";
import { useMemo } from "react";
import { refreshAll } from "@/api/client";

let navigateRef: ((to: string, opts?: { replace?: boolean }) => void) | null = null;
/** Registered by the app shell so non-component code (action adapter) can navigate. */
export function setNavigator(fn: typeof navigateRef) {
  navigateRef = fn;
}
export function navigate(to: string, opts?: { replace?: boolean }) {
  if (navigateRef) navigateRef(to, opts);
  else window.location.assign(to);
}

export function useRouter() {
  const nav = useNavigate();
  return useMemo(
    () => ({
      push: (to: string, _o?: { scroll?: boolean }) => nav(to),
      replace: (to: string, _o?: { scroll?: boolean }) => nav(to, { replace: true }),
      back: () => nav(-1),
      forward: () => nav(1),
      refresh: () => refreshAll(),
      prefetch: () => undefined,
    }),
    [nav],
  );
}

export function usePathname(): string {
  return useLocation().pathname;
}

/** Read-only URLSearchParams like Next.js (get, has, toString, size). */
export function useSearchParams(): URLSearchParams {
  const [params] = rrSearchParams();
  return params;
}

export class RedirectSignal extends Error {
  constructor(public to: string) {
    super("redirect");
  }
}
export class NotFoundSignal extends Error {}

/** Throwing variants, caught by the page error boundary (rarely used client-side). */
export function redirect(to: string): never {
  throw new RedirectSignal(to);
}
export function notFound(): never {
  throw new NotFoundSignal("not found");
}
