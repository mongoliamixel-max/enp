import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/server/auth";
import { isAdmin } from "@/server/access";
import { audit } from "@/server/audit";
import { prisma } from "@/server/db";
import { Logo } from "@/components/logo";
import { ManagementMobileNav, ManagementSidebar } from "@/components/management-nav";
import { UserMenu } from "@/components/app-nav";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

// Management area: SYSTEM_ADMIN only. This layout check is a convenience;
// every page (adminPage) and every server action (admin()) checks again,
// because layouts are not re-run on client-side navigation.
export default async function ManagementLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (!isAdmin(user)) {
    await audit(user.id, "ACCESS_DENIED", "PAGE", "/management");
    notFound();
  }
  const me = await prisma.employee.findUnique({ where: { id: user.id }, select: { position: true } });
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
        <UserMenu name={user.fullName} detail={me?.position ?? "Системийн админ"} />
      </aside>

      <header className="pt-safe sticky top-0 z-30 border-b border-border bg-white lg:hidden">
        <div className="flex h-14 items-center gap-2 px-2">
          <ManagementMobileNav />
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-3 pb-10 pt-3 text-sm lg:px-5 lg:pt-5">{children}</main>
    </div>
  );
}
