// Employee application shell — same markup as src/app/(app)/layout.tsx.
//   phone  (<1024px): compact header with the logo + bottom navigation;
//   desktop (≥1024px): fixed left sidebar and a wide content area.
import Link from "next/link";
import { Outlet } from "react-router";
import { Logo } from "@/components/logo";
import { BottomNav } from "@/components/bottom-nav";
import { AppSidebar } from "@/components/app-nav";
import { NotificationBell } from "@/components/notification-bell";
import { InstallHint } from "@/components/pwa/install-hint";
import { useApi } from "@/api/use-api";
import { useSession } from "@/session";

type Shell = { pendingRequests: number; unread: number; detail: string };

export function AppLayout() {
  const { user } = useSession();
  const shell = useApi<Shell>("/api/shell");
  const s = shell.data ?? { pendingRequests: 0, unread: 0, detail: "" };
  if (!user) return null;
  return (
    <div className="min-h-dvh lg:pl-56">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 flex-col border-r border-border bg-white lg:flex">
        <div className="flex h-14 shrink-0 items-center justify-between pl-6 pr-2">
          <Link href="/" aria-label="Нүүр">
            <Logo height={32} />
          </Link>
          <NotificationBell unread={s.unread} />
        </div>
        <div className="min-h-0 flex-1 pt-2">
          <AppSidebar requests={s.pendingRequests} admin={user.isAdmin} userName={user.fullName} userDetail={s.detail} />
        </div>
      </aside>
      <header className="pt-safe sticky top-0 z-30 border-b border-border bg-white lg:hidden">
        <div className="mx-auto flex h-14 max-w-2xl items-center px-4">
          <Link href="/" aria-label="Нүүр" className="flex min-h-11 items-center">
            <Logo height={30} />
          </Link>
          <span className="ml-auto">
            <NotificationBell unread={s.unread} />
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-3 text-sm pb-[calc(96px+env(safe-area-inset-bottom))] pt-3 lg:max-w-6xl lg:px-5 lg:pb-8 lg:pt-4">
        <InstallHint />
        <Outlet />
      </main>
      <div className="lg:hidden">
        <BottomNav badges={{ requests: s.pendingRequests }} />
      </div>
    </div>
  );
}
