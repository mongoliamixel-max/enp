// Shared page building blocks: title, loading skeleton (the old loading.tsx),
// error state (the old error.tsx) and not-found (not-found.tsx).
import { useEffect } from "react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import type { ApiState } from "@/api/use-api";

export function useTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · Mixel To-Do` : "Mixel To-Do";
  }, [title]);
}

export function Loading() {
  return (
    <div aria-busy="true" aria-label="Ачаалж байна" className="space-y-3">
      <div className="h-7 w-2/3 animate-pulse rounded bg-white" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-[var(--radius-lg)] border border-border bg-white" />
      ))}
    </div>
  );
}

export function NotFound() {
  useTitle("Хуудас олдсонгүй");
  return (
    <main className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-center justify-center px-5 text-center">
      <Logo height={40} />
      <h1 className="mt-6 text-xl font-bold">Хуудас олдсонгүй</h1>
      <p className="mt-1 text-muted-foreground">Хуудас байхгүй эсвэл үүнийг харах эрх танд алга.</p>
      <Link href="/" className="mt-6 inline-flex min-h-12 items-center rounded-[var(--radius-md)] bg-primary px-6 font-semibold text-white">
        Нүүр хуудас руу
      </Link>
    </main>
  );
}

export function ErrorView({ onRetry }: { onRetry?: () => void }) {
  return (
    <main className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-center justify-center px-5 text-center">
      <h1 className="text-xl font-bold">Алдаа гарлаа</h1>
      <p className="mt-1 text-muted-foreground">Түр зуурын алдаа гарсан эсвэл энэ үйлдлийг хийх эрх танд алга байна.</p>
      <div className="mt-6 flex w-full flex-col gap-2">
        {onRetry && (
          <button onClick={onRetry} className="min-h-12 rounded-[var(--radius-md)] bg-primary px-6 font-semibold text-white">
            Дахин оролдох
          </button>
        )}
        <Link href="/" className="inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] border border-border bg-white px-6 font-semibold">
          Нүүр хуудас руу
        </Link>
      </div>
    </main>
  );
}

/**
 * Render a page from an API state: skeleton while loading, not-found for
 * 403/404 (the old pages called notFound() for missing rights), error view
 * otherwise.
 */
export function Page<T>({ state, children }: { state: ApiState<T>; children: (data: T) => React.ReactNode }) {
  if (state.data !== undefined) return <>{children(state.data)}</>;
  if (state.error) {
    if (state.error.status === 403 || state.error.status === 404) return <NotFound />;
    if (state.error.status === 401) return null; // redirecting to /login
    return <ErrorView onRetry={state.reload} />;
  }
  return <Loading />;
}
