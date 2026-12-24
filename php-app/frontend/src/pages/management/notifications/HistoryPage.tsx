// src/app/management/notifications/history/page.tsx
import { useSearchParams } from "react-router";
import { retryBatchAction, retryNotificationAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination } from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { formatDateTime, truncate } from "@/lib/format";
import { EVENT_TYPE_LABELS, NOTIFICATION_STATUS, RULE_LABELS } from "@/lib/employee-status";
import { CenterTabs } from "@/app/management/notifications/center-tabs";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

const CHANNEL_NAMES: Record<string, string> = { TIMELY: "Timely", WEB_PUSH: "Web Push" };

/** One badge for a whole send: the "worst" state wins so problems stay visible. */
function batchStatus(counts: Record<string, number>) {
  const order = ["FAILED", "QUEUED", "SENDING", "SENT", "SIMULATED", "SKIPPED", "CANCELLED"];
  const present = order.filter((k) => counts[k]);
  if (!present.length) return { key: "QUEUED", partial: false };
  const key = present[0] === "SENDING" ? "QUEUED" : present[0];
  return { key, partial: present.length > 1 };
}

type ApiRow = {
  id: string;
  title: string;
  eventType: string;
  source: string;
  automationKey: string | null;
  scheduleRepeat: string | null;
  hasSchedule: boolean;
  recipients: number;
  channels: string[];
  scheduledFor: string | null;
  submittedAt: string | null;
  counts: Record<string, number>;
  reason: string | null;
  retryable: boolean;
  creator: string;
};
type ListData = { total: number; page: number; pages: number; rows: ApiRow[]; departments: { id: string; name: string }[]; scheduledCount: number };

const FIELDS = ["from", "to", "q", "dept", "type", "status", "channel"] as const;

export default function HistoryPage() {
  const [sp] = useSearchParams();
  const batch = sp.get("batch");
  if (batch) return <BatchDetail batchId={batch.slice(0, 100)} />;
  return <HistoryList sp={sp} />;
}

function HistoryList({ sp }: { sp: URLSearchParams }) {
  useTitle("Илгээсэн түүх");
  const v = Object.fromEntries(FIELDS.map((k) => [k, k === "q" ? (sp.get(k) ?? "").trim().slice(0, 60) : sp.get(k) ?? ""])) as Record<(typeof FIELDS)[number], string>;
  const qs = new URLSearchParams(Object.entries(v).filter(([, x]) => x)).toString();
  const apiQs = new URLSearchParams(Object.entries({ ...v, page: sp.get("page") ?? "" }).filter(([, x]) => x)).toString();
  const state = useApi<ListData>(`/api/management/notifications/history${apiQs ? `?${apiQs}` : ""}`, { revive: false });
  const activeFilters = Object.values(v).filter(Boolean).length;

  return (
    <Page state={state}>
      {({ total, page, pages, rows: apiRows, departments, scheduledCount }) => {
        const rows = apiRows.map((s) => {
          const st = batchStatus(s.counts);
          const type = EVENT_TYPE_LABELS[s.eventType] ?? s.eventType;
          const rule = s.automationKey ? RULE_LABELS[s.automationKey]?.name ?? s.automationKey : s.hasSchedule ? (s.scheduleRepeat === "ONCE" ? "Нэг удаагийн товлолт" : "Давтамжтай товлолт") : s.source === "AUTOMATION" ? "Ажлын автомат мэдэгдэл" : "—";
          return {
            ...s,
            type,
            rule,
            channels: s.channels.map((c) => CHANNEL_NAMES[c] ?? c).join(" + "),
            status: NOTIFICATION_STATUS[st.key] ?? NOTIFICATION_STATUS.QUEUED,
            partial: st.partial,
          };
        });
        return (
          <>
            <PageHeader
              title="Илгээсэн түүх"
              subtitle="«API хүлээн авсан» нь Timely эсвэл Push үйлчилгээ хүсэлтийг хүлээн авсныг илэрхийлнэ — утсанд харагдсан гэсэн баталгаа биш. Апп доторх уншсан/дарсан төлөвийг дэлгэрэнгүйд харуулна."
              action={
                <LinkButton href="/management/notifications/new" size="sm">
                  Мэдэгдэл илгээх
                </LinkButton>
              }
            />
            <CenterTabs active="history" />
            {scheduledCount > 0 && (
              <Alert className="mb-4">
                {scheduledCount} идэвхтэй товлолт байна.{" "}
                <a href="/management/notifications" className="font-semibold underline underline-offset-4">
                  Товлосон мэдэгдлүүд
                </a>
              </Alert>
            )}
            <FilterBar
              action="/management/notifications/history"
              active={activeFilters}
              fields={[
                { type: "date", name: "from", label: "Эхлэх огноо", value: v.from },
                { type: "date", name: "to", label: "Дуусах огноо", value: v.to },
                { type: "search", name: "q", label: "Ажилтан", value: v.q, placeholder: "Нэрээр" },
                { type: "select", name: "dept", label: "Хэлтэс", value: v.dept, options: [{ value: "", label: "Бүх хэлтэс" }, ...departments.map((d) => ({ value: d.id, label: d.name }))] },
                {
                  type: "select",
                  name: "type",
                  label: "Төрөл",
                  value: v.type,
                  options: [
                    { value: "", label: "Бүгд" },
                    { value: "manual", label: "Гараар" },
                    { value: "scheduled", label: "Товлосон" },
                    { value: "attendance", label: "Ирцийн сануулга" },
                    { value: "task", label: "Ажлын мэдэгдэл" },
                    { value: "request", label: "Ажлын хүсэлт" },
                    { value: "test", label: "Туршилт" },
                  ],
                },
                {
                  type: "select",
                  name: "status",
                  label: "Төлөв",
                  value: v.status,
                  options: [
                    { value: "", label: "Бүгд" },
                    { value: "QUEUED", label: "Хүлээгдэж байна" },
                    { value: "SENT", label: "API хүлээн авсан" },
                    { value: "FAILED", label: "Амжилтгүй" },
                    { value: "SKIPPED", label: "Алгассан" },
                    { value: "CANCELLED", label: "Цуцалсан" },
                    { value: "SIMULATED", label: "Туршилт (илгээгээгүй)" },
                  ],
                },
                { type: "select", name: "channel", label: "Суваг", value: v.channel, options: [{ value: "", label: "Бүгд" }, { value: "TIMELY", label: "Timely" }, { value: "WEB_PUSH", label: "Web Push" }] },
              ]}
            />

            {!rows.length ? (
              <EmptyState title="Түүх алга" text={activeFilters ? "Шүүлтүүрээ өөрчилнө үү." : undefined} />
            ) : (
              <>
                <div className="hidden lg:block">
                  <Table>
                    <THead>
                      <TR>
                        <TH>Гарчиг</TH>
                        <TH>Төрөл</TH>
                        <TH>Хүлээн авагч</TH>
                        <TH>Товлосон цаг</TH>
                        <TH>Илгээсэн цаг</TH>
                        <TH>API төлөв</TH>
                        <TH>Үүсгэсэн</TH>
                        <TH>
                          <span className="sr-only">Үйлдэл</span>
                        </TH>
                      </TR>
                    </THead>
                    <TBody>
                      {rows.map((r) => (
                        <TR key={r.id}>
                          <TD className="max-w-[220px]">
                            <a href={`/management/notifications/history?batch=${encodeURIComponent(r.id)}`} className="font-semibold hover:text-primary hover:underline">
                              {r.title}
                            </a>
                          </TD>
                          <TD>{r.type}{r.rule !== "—" && r.rule !== r.type && <span className="block text-xs text-muted-foreground">{r.rule}</span>}</TD>
                          <TD>{r.recipients}{r.channels && <span className="block text-xs text-muted-foreground">{r.channels}</span>}</TD>
                          <TD className="whitespace-nowrap">{r.scheduledFor ? formatDateTime(r.scheduledFor) : "—"}</TD>
                          <TD className="whitespace-nowrap">{r.submittedAt ? formatDateTime(r.submittedAt) : "—"}</TD>
                          <TD>
                            <Badge variant={r.status.variant}>{r.status.label}</Badge>
                            {r.partial && <span className="mt-1 block text-xs text-muted-foreground">Хэсэгчлэн</span>}
                            {r.reason && <span className="block max-w-[220px] text-xs" title={r.reason}>{truncate(r.reason, 100)}</span>}
                          </TD>
                          <TD className="text-sm">{r.creator}</TD>
                          <TD>
                            {r.retryable && (
                              <ActionForm action={retryBatchAction.bind(null, r.id)}>
                                <SubmitButton size="sm" variant="outline">
                                  Дахин
                                </SubmitButton>
                              </ActionForm>
                            )}
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
                <div className="space-y-2 lg:hidden">
                  {rows.map((r) => (
                    <Card key={r.id} className="p-3">
                      <div className="flex items-start justify-between gap-3">
                        <a href={`/management/notifications/history?batch=${encodeURIComponent(r.id)}`} className="min-w-0 font-semibold">
                          {r.title}
                        </a>
                        <Badge variant={r.status.variant}>{r.status.label}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {r.type} · {r.recipients} хүлээн авагч · {formatDateTime(r.submittedAt ?? r.scheduledFor)}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {r.rule !== "—" && r.rule !== r.type ? `${r.rule} · ` : ""}
                        {r.creator}
                      </p>
                      {r.reason && <p className="mt-1 text-sm text-destructive">{truncate(r.reason, 140)}</p>}
                      {r.retryable && (
                        <ActionForm action={retryBatchAction.bind(null, r.id)} className="mt-3">
                          <SubmitButton size="sm" variant="outline" className="w-full">
                            Дахин илгээх
                          </SubmitButton>
                        </ActionForm>
                      )}
                    </Card>
                  ))}
                </div>
              </>
            )}
            <Pagination page={page} pages={pages} total={total} base={`/management/notifications/history${qs ? `?${qs}` : ""}`} />
          </>
        );
      }}
    </Page>
  );
}

type Item = {
  id: string;
  title: string;
  body: string;
  eventType: string;
  status: string;
  statusNote: string | null;
  retryable: boolean;
  sentAt: string | null;
  scheduledFor: string | null;
  createdAt: string;
  duplicate: boolean;
  channel: string;
  deviceCount: number | null;
  acceptedCount: number | null;
  inboxId: string | null;
  read: boolean;
  clicked: boolean;
  employee: { fullName: string; isActive: boolean; department: { name: string } | null };
};

function BatchDetail({ batchId }: { batchId: string }) {
  const state = useApi<{ batchId: string; items: Item[] }>(`/api/management/notifications/history?batch=${encodeURIComponent(batchId)}`, { revive: false });
  useTitle(state.data?.items[0]?.title ?? "Илгээсэн түүх");
  return (
    <Page state={state}>
      {({ items }) => {
        if (!items.length) {
          return (
            <>
              <PageHeader title="Илгээлт олдсонгүй" back="/management/notifications/history" />
              <EmptyState title="Ийм илгээлт алга" />
            </>
          );
        }
        const first = items[0];
        const failed = items.filter((i) => i.status === "FAILED" && i.retryable).length;
        return (
          <>
            <PageHeader title={first.title} back="/management/notifications/history" subtitle={`${EVENT_TYPE_LABELS[first.eventType] ?? first.eventType} · ${items.length} хүлээн авагч · ${formatDateTime(first.createdAt)}`} />
            <Card className="mb-4 whitespace-pre-line break-words p-3 text-[13px]">{first.body}</Card>
            {failed > 0 && (
              <ActionForm action={retryBatchAction.bind(null, batchId)} className="mb-4">
                <SubmitButton variant="outline">Амжилтгүй {failed}-г дахин илгээх</SubmitButton>
              </ActionForm>
            )}
            <Card className="divide-y divide-border">
              {items.map((i) => {
                const st = NOTIFICATION_STATUS[i.status] ?? NOTIFICATION_STATUS.QUEUED;
                return (
                  <div key={i.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {i.employee.fullName}
                        {!i.employee.isActive && <span className="ml-2 text-sm font-normal text-muted-foreground">(хандалт хаагдсан)</span>}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {i.employee.department?.name ?? "—"}
                        {i.sentAt ? ` · ${formatDateTime(i.sentAt)}` : ""}
                        {i.duplicate ? " · Timely: давхардсан хүсэлт" : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {CHANNEL_NAMES[i.channel] ?? i.channel}
                        {i.channel === "WEB_PUSH" && i.deviceCount !== null ? ` · ${i.acceptedCount ?? 0}/${i.deviceCount} төхөөрөмж хүлээн авсан` : ""}
                        {i.inboxId && i.clicked ? " · Дарсан" : i.inboxId && i.read ? " · Апп дотор уншсан" : i.inboxId ? " · Уншаагүй" : ""}
                      </p>
                      {i.statusNote && <p className="text-sm text-muted-foreground">{truncate(i.statusNote, 200)}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant={st.variant}>{st.label}</Badge>
                      {i.status === "FAILED" && i.retryable && (
                        <ActionForm action={retryNotificationAction.bind(null, i.id)}>
                          <SubmitButton size="sm" variant="ghost">
                            Дахин
                          </SubmitButton>
                        </ActionForm>
                      )}
                    </div>
                  </div>
                );
              })}
            </Card>
          </>
        );
      }}
    </Page>
  );
}
