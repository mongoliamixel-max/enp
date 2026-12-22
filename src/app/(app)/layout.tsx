import Link from "next/link";
import { requireUser } from "@/server/auth";
import { prisma } from "@/server/db";
import { isManager } from "@/server/access";
import { Logo } from "@/components/logo";
import { BottomNav } from "@/components/bottom-nav";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const pendingRequests = isManager(user) ? await prisma.request.count({ where: { recipientId: user.id, status: "PENDING" } }) : 0;
  return (
    <div className="min-h-dvh">
      <header className="pt-safe sticky top-0 z-30 border-b border-border bg-white">
        <div className="mx-auto flex h-14 max-w-2xl items-center px-4">
          <Link href="/" aria-label="Нүүр" className="flex min-h-11 items-center">
            <Logo height={30} />
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 pb-[calc(96px+env(safe-area-inset-bottom))] pt-4">{children}</main>
      <BottomNav badges={{ requests: pendingRequests }} />
    </div>
  );
}
