import Link from "next/link";
import { Logo } from "@/components/logo";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-5 text-center">
      <Logo height={40} />
      <h1 className="mt-6 text-xl font-bold">Хуудас олдсонгүй</h1>
      <p className="mt-1 text-muted-foreground">Хуудас байхгүй эсвэл үүнийг харах эрх танд алга.</p>
      <Link href="/" className="mt-6 inline-flex min-h-12 items-center rounded-[var(--radius-md)] bg-primary px-6 font-semibold text-white">
        Нүүр хуудас руу
      </Link>
    </main>
  );
}
