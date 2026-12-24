// src/app/(app)/requests/page.tsx
import Link from "next/link";
import { useSearchParams } from "react-router";
import { cancelRequestAction, decideRequestAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Label, Textarea } from "@/components/ui/input";
import { RequestStatusBadge } from "@/components/status-badge";
import { formatDateTime, formatDue, shortName } from "@/lib/format";
import { NOTE_MAX, REQUEST_TYPE_LABELS, isRequestType } from "@/lib/constants";
import { useApi } from "@/api/use-api";
import { useSession } from "@/session";
import { Page, useTitle } from "@/pages/page-kit";
import type { RequestView } from "./types";

function RequestBody({ r, showRequester }: { r: RequestView; showRequester: boolean }) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {showRequester && <p className="font-semibold">{shortName(r.requester)}</p>}
          <p className={showRequester ? "text-[13px] text-muted-foreground" : "font-semibold"}>{isRequestType(r.type) ? REQUEST_TYPE_LABELS[r.type] : r.type}</p>
        </div>
        <RequestStatusBadge status={r.status} />
      </div>
      {r.task && (
        <Link href={`/tasks/${r.task.id}`} className="mt-2 block text-[13px] font-semibold text-primary underline-offset-2 hover:underline">
          {r.task.title}
        </Link>
      )}
      <p className="mt-2 whitespace-pre-wrap text-base">{r.body}</p>
      {r.requestedDueAt && (
        <p className="mt-2 text-[13px]">
          Шинэ хугацаа: <b>{formatDue(r.requestedDueAt)}</b>
          {r.assignee?.dueAt && <span className="text-muted-foreground"> (одоо: {formatDue(r.assignee.dueAt)})</span>}
        </p>
      )}
      {r.decisionNote && <p className="mt-2 rounded-[var(--radius-md)] bg-muted px-3 py-2 text-[13px]">Хариу: {r.decisionNote}</p>}
      <p className="mt-2 text-sm text-muted-foreground">{formatDateTime(r.createdAt)}</p>
    </>
  );
}

export default function RequestsPage() {
  useTitle("Хүсэлт");
  const { user } = useSession();
  const manager = Boolean(user?.isManager);
  const [sp] = useSearchParams();
  const state = useApi<{ tab: "inbox" | "decided" | "mine"; list: RequestView[] }>(`/api/requests?tab=${encodeURIComponent(sp.get("tab") ?? "")}`);
  const header = <PageHeader title="Хүсэлт" action={<LinkButton href="/requests/new" size="sm">+ Шинэ</LinkButton>} />;
  return (
    <Page state={state}>
      {({ tab, list }) => {
        const tabs = manager ? (
          <Tabs
            label="Хүсэлтийн жагсаалт"
            active={tab}
            items={[
              { key: "inbox", label: "Шийдвэрлэх", href: "/requests" },
              { key: "decided", label: "Шийдсэн", href: "/requests?tab=decided" },
              { key: "mine", label: "Миний", href: "/requests?tab=mine" },
            ]}
          />
        ) : null;
        if (tab === "inbox" || tab === "decided") {
          return (
            <>
              {header}
              {tabs}
              {list.length ? (
                <div className="space-y-2">
                  {list.map((r) => (
                    <Card key={r.id} className="p-3">
                      <RequestBody r={r} showRequester />
                      {r.status === "PENDING" && (
                        <div className="mt-4 grid grid-cols-2 gap-2">
                          <ActionForm action={decideRequestAction.bind(null, r.id)}>
                            <input type="hidden" name="decision" value="APPROVE" />
                            <SubmitButton className="w-full">Зөвшөөрөх</SubmitButton>
                          </ActionForm>
                          <Sheet trigger="Татгалзах" triggerClassName="w-full" title="Хүсэлтийг татгалзах уу?" description="Шалтгааныг товч бичвэл ажилтанд ойлгомжтой.">
                            <ActionForm action={decideRequestAction.bind(null, r.id)} className="space-y-2">
                              <input type="hidden" name="decision" value="REJECT" />
                              <Label htmlFor={`rej-${r.id}`}>Шалтгаан (заавал биш)</Label>
                              <Textarea id={`rej-${r.id}`} name="note" maxLength={NOTE_MAX} />
                              <SubmitButton variant="destructive" className="w-full">
                                Татгалзах
                              </SubmitButton>
                            </ActionForm>
                          </Sheet>
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
              ) : (
                <EmptyState title={tab === "inbox" ? "Шийдвэрлэх хүсэлт алга" : "Шийдсэн хүсэлт алга"} />
              )}
            </>
          );
        }
        return (
          <>
            {header}
            {tabs}
            {list.length ? (
              <div className="space-y-2">
                {list.map((r) => (
                  <Card key={r.id} className="p-3">
                    <RequestBody r={r} showRequester={false} />
                    <p className="mt-1 text-sm text-muted-foreground">Хүлээн авагч: {shortName(r.recipient)}</p>
                    {r.status === "PENDING" && (
                      <ActionForm action={cancelRequestAction.bind(null, r.id)} className="mt-3">
                        <SubmitButton variant="outline" size="sm" className="w-full">
                          Хүсэлтийг цуцлах
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </Card>
                ))}
              </div>
            ) : (
              <EmptyState
                title="Та одоогоор хүсэлт илгээгээгүй байна"
                text="Ажлын хугацаа сунгах, даалгавар өөрчлөх эсвэл ажлын асуудал шийдвэрлүүлэх бол хүсэлт илгээнэ."
                action={<LinkButton href="/requests/new">Хүсэлт илгээх</LinkButton>}
              />
            )}
            <p className="mt-6 text-center text-sm text-muted-foreground">Чөлөө, ээлжийн амралт, ирцийн хүсэлтийг Timely апп-аас гаргана.</p>
          </>
        );
      }}
    </Page>
  );
}
