import Link from "next/link";
import { requireUser } from "@/server/auth";
import { prisma } from "@/server/db";
import { isAdmin, isManager } from "@/server/access";
import { Logo } from "@/components/logo";
import { BottomNav } from "@/components/bottom-nav";
import { AppSidebar } from "@/components/app-nav";
import { NotificationBell } from "@/components/notification-bell";
import { InstallHint } from "@/components/pwa/install-hint";

export const dynamic = "force-dynamic";

// Employee application shell.
//   phone  (<1024px): compact header with the logo + bottom navigation;
//   desktop (≥1024px): fixed left sidebar (logo, navigation, profile menu) and
//   a wide content area — never a narrow phone column in the middle.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [pendingRequests, me, unread] = await Promise.all([
    isManager(user) ? prisma.request.count({ where: { recipientId: user.id, status: "PENDING" } }) : Promise.resolve(0),
    prisma.employee.findUnique({ where: { id: user.id }, select: { position: true, department: { select: { name: true } } } }),
    prisma.inboxNotification.count({ where: { employeeId: user.id, readAt: null } }),
  ]);
  const detail = [me?.department?.name, me?.position].filter(Boolean).join(" · ");
  return (
    <div className="min-h-dvh lg:pl-56">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 flex-col border-r border-border bg-white lg:flex">
        <div className="flex h-14 shrink-0 items-center justify-between pl-6 pr-2">
          <Link href="/" aria-label="Нүүр">
            <Logo height={32} />
          </Link>
          <NotificationBell unread={unread} />
        </div>
        <div className="min-h-0 flex-1 pt-2">
          <AppSidebar requests={pendingRequests} admin={isAdmin(user)} userName={user.fullName} userDetail={detail} />
        </div>
      </aside>

      <header className="pt-safe sticky top-0 z-30 border-b border-border bg-white lg:hidden">
        <div className="mx-auto flex h-14 max-w-2xl items-center px-4">
          <Link href="/" aria-label="Нүүр" className="flex min-h-11 items-center">
            <Logo height={30} />
          </Link>
          <span className="ml-auto">
            <NotificationBell unread={unread} />
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-3 text-sm pb-[calc(96px+env(safe-area-inset-bottom))] pt-3 lg:max-w-6xl lg:px-5 lg:pb-8 lg:pt-4">
        <InstallHint />
        {children}
      </main>
      <div className="lg:hidden">
        <BottomNav badges={{ requests: pendingRequests }} />
      </div>
    </div>
  );
}
