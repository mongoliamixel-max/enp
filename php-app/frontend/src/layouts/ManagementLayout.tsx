// Management area shell — same markup as src/app/management/layout.tsx.
// SYSTEM_ADMIN only: non-admins see "not found" (and every API call checks again).
import Link from "next/link";
import { Outlet } from "react-router";
import { Logo } from "@/components/logo";
import { ManagementMobileNav, ManagementSidebar } from "@/components/management-nav";
import { UserMenu } from "@/components/app-nav";
import { useApi } from "@/api/use-api";
import { useSession } from "@/session";
import { NotFound } from "@/pages/page-kit";

export function ManagementLayout() {
  const { user } = useSession();
  const me = useApi<{ position: string | null }>(user?.isAdmin ? "/api/management/me" : null);
  if (!user) return null;
  if (!user.isAdmin) return <NotFound />;
  return (
    <div className="min-h-dvh lg:pl-56">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 flex-col border-r border-border bg-white lg:flex">
        <Link href="/management" className="flex h-14 shrink-0 items-center gap-3 px-6" aria-label="Удирдлага">
          <Logo height={30} />
        </Link>
        <p className="px-6 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Удирдлага</p>
        <div className="min-h-0 flex-1 pb-2">
          <ManagementSidebar />
        </div>
        <UserMenu name={user.fullName} detail={me.data?.position ?? "Системийн админ"} />
      </aside>
      <header className="pt-safe sticky top-0 z-30 border-b border-border bg-white lg:hidden">
        <div className="flex h-14 items-center gap-2 px-2">
          <ManagementMobileNav />
        </div>
      </header>
      <main className="mx-auto max-w-[1440px] px-3 pb-10 pt-3 text-sm lg:px-5 lg:pt-5">
        <Outlet />
      </main>
    </div>
  );
}
