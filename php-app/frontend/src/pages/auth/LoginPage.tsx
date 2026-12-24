// src/app/login/page.tsx
import Link from "next/link";
import { Navigate, useSearchParams } from "react-router";
import { Logo } from "@/components/logo";
import { LoginForm } from "@/app/login/login-form";
import { LogoutCleanup } from "@/app/login/logout-cleanup";
import { safeAppPath } from "@/lib/notify-links";
import { useSession } from "@/session";
import { useTitle } from "@/pages/page-kit";

export default function LoginPage() {
  useTitle("Нэвтрэх");
  const [params] = useSearchParams();
  const next = safeAppPath(params.get("next")) ?? "";
  const { user, loading } = useSession();
  if (loading) return null;
  if (user) return <Navigate to={next || "/"} replace />;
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
