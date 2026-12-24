import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/server/auth";
import { Logo } from "@/components/logo";
import { LoginForm } from "./login-form";
import { LogoutCleanup } from "./logout-cleanup";
import { safeAppPath } from "@/lib/notify-links";

export const dynamic = "force-dynamic";
export const metadata = { title: "Нэвтрэх" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const raw = (await searchParams).next;
  const next = safeAppPath(Array.isArray(raw) ? raw[0] : raw) ?? "";
  if (await getUser()) redirect(next || "/");
  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
      <LogoutCleanup />
      <div className="mb-8 flex flex-col items-center text-center">
        <Logo height={56} />
        <h1 className="mt-6 text-2xl font-bold">Mixel To-Do</h1>
        <p className="mt-1 text-muted-foreground">Ажлын даалгавар, хүсэлт нэг дор</p>
      </div>
      <div className="rounded-[var(--radius-lg)] border border-border bg-white p-5">
        <LoginForm next={next} />
      </div>
      <div className="mt-6 text-center text-[15px]">
        <p className="text-muted-foreground">Анх удаа нэвтэрч байна уу?</p>
        <Link href="/activate" className="mt-1 inline-flex min-h-11 items-center font-semibold text-primary">
          Идэвхжүүлэх кодоор бүртгүүлэх
        </Link>
        <p className="mt-4 text-sm text-muted-foreground">Нууц үгээ мартсан бол системийн админаас шинэ код авна уу.</p>
      </div>
    </main>
  );
}
