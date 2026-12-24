// src/app/(app)/notifications/page.tsx — the employee's own Notification Center.
import Link from "next/link";
import { useSearchParams } from "react-router";
import { markAllReadAction } from "@/app/actions/push";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { Pagination } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { EVENT_TYPE_LABELS } from "@/lib/employee-status";
import { EVENT_LABELS } from "@/lib/notification-labels";
import { MarkAllRead, MarkRead } from "@/app/(app)/notifications/read-buttons";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

const label = (c: string) => EVENT_LABELS[c] ?? EVENT_TYPE_LABELS[c] ?? (c === "GENERAL_ANNOUNCEMENT" ? "Ерөнхий мэдээлэл" : c === "TEST" ? "Туршилт" : "Мэдэгдэл");

type Data = { total: number; unread: number; page: number; pages: number; items: { id: string; title: string; body: string; category: string; createdAt: Date; readAt: Date | null; link: string | null }[] };

export default function InboxPage() {
  useTitle("Мэдэгдэл");
  const [sp] = useSearchParams();
  const unreadOnly = sp.get("filter") === "unread";
  const q = new URLSearchParams();
  if (unreadOnly) q.set("filter", "unread");
  if (sp.get("page")) q.set("page", sp.get("page")!);
  const state = useApi<Data>(`/api/notifications?${q}`);
  return (
    <Page state={state}>
      {({ total, unread, page, pages, items }) => (
        <>
          <PageHeader title="Мэдэгдэл" subtitle={unread ? `${unread} уншаагүй` : "Бүгдийг уншсан"} action={unread ? <MarkAllRead action={markAllReadAction} /> : undefined} />
          {sp.get("missing") && <Alert variant="warning" className="mb-3">Мэдэгдэл олдсонгүй эсвэл таньд хамаарахгүй байна.</Alert>}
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
      )}
    </Page>
  );
}
