// src/app/activate/page.tsx
import Link from "next/link";
import { Logo } from "@/components/logo";
import { ActivateForm } from "@/app/activate/activate-form";
import { useTitle } from "@/pages/page-kit";

export default function ActivatePage() {
  useTitle("Бүртгэл идэвхжүүлэх");
  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
      <div className="mb-6 flex flex-col items-center text-center">
        <Logo height={48} />
        <h1 className="mt-6 text-2xl font-bold">Бүртгэл идэвхжүүлэх</h1>
        <p className="mt-1 text-muted-foreground">Системийн админаас авсан 8 тэмдэгттэй кодоо оруулна уу.</p>
      </div>
      <div className="rounded-[var(--radius-lg)] border border-border bg-white p-5">
        <ActivateForm />
      </div>
      <Link href="/login" className="mx-auto mt-6 inline-flex min-h-11 items-center text-[15px] font-semibold text-primary">
        Нэвтрэх хуудас руу буцах
      </Link>
    </main>
  );
}
