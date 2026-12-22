"use client";
import Link from "next/link";

// Never shows raw error details to users.
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-5 text-center">
      <h1 className="text-xl font-bold">Алдаа гарлаа</h1>
      <p className="mt-1 text-muted-foreground">Түр зуурын алдаа гарсан эсвэл энэ үйлдлийг хийх эрх танд алга байна.</p>
      <div className="mt-6 flex w-full flex-col gap-2">
        <button onClick={reset} className="min-h-12 rounded-[var(--radius-md)] bg-primary px-6 font-semibold text-white">
          Дахин оролдох
        </button>
        <Link href="/" className="inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] border border-border bg-white px-6 font-semibold">
          Нүүр хуудас руу
        </Link>
      </div>
    </main>
  );
}
