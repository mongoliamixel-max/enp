import Link from "next/link";
import { requireUser } from "@/server/auth";
import { prisma } from "@/server/db";
import { markAllReadAction } from "@/app/actions/push";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { Pagination, pageOf } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { EVENT_TYPE_LABELS } from "@/lib/employee-status";
import { EVENT_LABELS } from "@/server/notifications/templates";
import { MarkAllRead, MarkRead } from "./read-buttons";

export const metadata = { title: "Мэдэгдэл" };
export const dynamic = "force-dynamic";

const PAGE = 20;
const label = (c: string) => (EVENT_LABELS as Record<string, string>)[c] ?? EVENT_TYPE_LABELS[c] ?? (c === "GENERAL_ANNOUNCEMENT" ? "Ерөнхий мэдээлэл" : c === "TEST" ? "Туршилт" : "Мэдэгдэл");

// Employee Notification Center: only the signed-in employee's own entries.
// Kept regardless of the delivery channel (Timely / Web Push / none).
export default async function NotificationsInbox({ searchParams }: { searchParams: Promise<{ page?: string; filter?: string; missing?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const unreadOnly = sp.filter === "unread";
  const where = { employeeId: user.id, ...(unreadOnly ? { readAt: null } : {}) };
  const [total, unread] = await Promise.all([prisma.inboxNotification.count({ where }), prisma.inboxNotification.count({ where: { employeeId: user.id, readAt: null } })]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const page = pageOf(sp.page, pages);
  const items = await prisma.inboxNotification.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, select: { id: true, title: true, body: true, category: true, createdAt: true, readAt: true, link: true } });
  return (
    <>
      <PageHeader
        title="Мэдэгдэл"
        subtitle={unread ? `${unread} уншаагүй` : "Бүгдийг уншсан"}
        action={unread ? <MarkAllRead action={markAllReadAction} /> : undefined}
      />
      {sp.missing && <Alert variant="warning" className="mb-3">Мэдэгдэл олдсонгүй эсвэл таньд хамаарахгүй байна.</Alert>}
      <div className="mb-3 flex gap-2">
        <LinkButton href="/notifications" size="sm" variant={unreadOnly ? "outline" : "default"}>Бүгд</LinkButton>
        <LinkButton href="/notifications?filter=unread" size="sm" variant={unreadOnly ? "default" : "outline"}>Уншаагүй ({unread})</LinkButton>
        <LinkButton href="/account#notifications" size="sm" variant="ghost" className="ml-auto">Тохиргоо</LinkButton>
      </div>
      {items.length ? (
        <Card className="divide-y divide-border">
          {items.map((n) => (
            <div key={n.id} className={`flex gap-3 px-4 py-3 ${n.readAt ? "" : "bg-primary-soft/40"}`}>
              <span className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-primary"}`} aria-label={n.readAt ? "Уншсан" : "Уншаагүй"} />
              <div className="min-w-0 flex-1">
                <Link href={`/n/${n.id}`} prefetch={false} className="block">
                  <p className={`text-[15px] ${n.readAt ? "" : "font-semibold"}`}>{n.title}</p>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{n.body}</p>
                </Link>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{label(n.category)}</Badge>
                  <span>{formatDateTime(n.createdAt)}</span>
                  {!n.readAt && <MarkRead id={n.id} />}
                </div>
              </div>
            </div>
          ))}
        </Card>
      ) : (
        <EmptyState title={unreadOnly ? "Уншаагүй мэдэгдэл алга" : "Мэдэгдэл алга"} text="Шинэ ажил, хүсэлт болон зарлалын мэдэгдлүүд энд хадгалагдана." />
      )}
      <Pagination showTotal={false} page={page} pages={pages} total={total} base={`/notifications${unreadOnly ? "?filter=unread" : ""}`} />
    </>
  );
}
