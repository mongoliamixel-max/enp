// src/app/management/notifications/page.tsx
import { useSearchParams } from "react-router";
import { scheduleStatusAction, retryBatchAction, runScheduleNowAction } from "@/app/actions/admin";
import { CenterTabs } from "@/app/management/notifications/center-tabs";
import { CHANNEL_LABELS, isChannel } from "@/lib/notify-links";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Icon } from "@/components/icons";
import { formatDateTime, truncate } from "@/lib/format";
import { EVENT_TYPE_LABELS, WEEKDAY_LABELS } from "@/lib/employee-status";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

const SCHEDULE_STATUS: Record<string, { label: string; variant: "primary" | "warning" | "outline" | "success" }> = {
  ACTIVE: { label: "Идэвхтэй", variant: "primary" },
  PAUSED: { label: "Түр зогссон", variant: "warning" },
  CANCELLED: { label: "Цуцалсан", variant: "outline" },
  COMPLETED: { label: "Дууссан", variant: "success" },
};

type Schedule = {
  id: string;
  title: string;
  body: string;
  repeat: string;
  weekdays: string | null;
  timeOfDay: string;
  startDate: string;
  extraTimes: string | null;
  monthDays: string | null;
  intervalMinutes: number | null;
  endDate: string | null;
  channel: string;
  status: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  recipients: number;
  createdBy: { fullName: string } | null;
};
type Sample = { batchId: string; title: string; eventType: string; statusNote: string | null; createdAt: string; retryable: boolean; count: number };
type Data = { tab: "scheduled" | "recurring" | "failed"; onceCount: number; recurringCount: number; failedCount: number; samples?: Sample[]; schedules?: Schedule[] };

function repeatText(s: { repeat: string; weekdays: string | null; timeOfDay: string; startDate: string; extraTimes: string | null; monthDays: string | null; intervalMinutes: number | null; endDate: string | null }) {
  const times = [s.timeOfDay, ...(s.extraTimes ? s.extraTimes.split(",") : [])].join(", ");
  const until = s.endDate ? ` (${s.endDate} хүртэл)` : "";
  if (s.repeat === "ONCE") return `${s.startDate} ${s.timeOfDay}`;
  if (s.repeat === "DAILY") return `Өдөр бүр ${times}${until}`;
  if (s.repeat === "WORKDAYS") return `Ажлын өдөр бүр ${times}${until}`;
  if (s.repeat === "MONTHLY") return `Сар бүрийн ${(s.monthDays ?? "").replace(/\bL\b/, "сүүлийн өдөр")}-нд ${times}${until}`;
  if (s.repeat === "INTERVAL") return `${s.intervalMinutes} минут тутам, ${s.startDate} ${s.timeOfDay}-аас${until}`;
  const days = (s.weekdays ?? "")
    .split(",")
    .filter(Boolean)
    .map((d) => WEEKDAY_LABELS[Number(d)])
    .join(", ");
  return `${days} ${times}${until}`;
}

export default function NotificationsPage() {
  useTitle("Мэдэгдэл");
  const [sp] = useSearchParams();
  const raw = sp.get("tab");
  const tabParam = raw === "recurring" || raw === "failed" ? raw : "scheduled";
  const state = useApi<Data>(`/api/management/notifications?tab=${tabParam}`, { revive: false });

  return (
    <Page state={state}>
      {({ tab, onceCount, recurringCount, failedCount, samples = [], schedules = [] }) => {
        const header = (
          <>
            <PageHeader
              title="Notification Center"
              subtitle="Товлосон болон давтамжтай мэдэгдлүүд (Timely, Web Push). Хэн ч нэвтрээгүй үед сервер дээр илгээгдэнэ."
              action={
                <div className="flex flex-wrap justify-end gap-2">
                  <LinkButton href="/management/notifications/history" variant="outline" size="sm">
                    Илгээсэн түүх
                  </LinkButton>
                  <LinkButton href="/management/notifications/new" size="sm">
                    <Icon name="send" size={18} /> Мэдэгдэл илгээх
                  </LinkButton>
                </div>
              }
            />
            <CenterTabs active="scheduled" />
            <Tabs
              label="Мэдэгдлийн төрөл"
              active={tab}
              items={[
                { key: "scheduled", label: "Товлосон", href: "/management/notifications", count: onceCount },
                { key: "recurring", label: "Давтамжтай", href: "/management/notifications?tab=recurring", count: recurringCount },
                { key: "failed", label: "Амжилтгүй", href: "/management/notifications?tab=failed", count: failedCount },
              ]}
            />
          </>
        );

        if (tab === "failed") {
          return (
            <>
              {header}
              {samples.length ? (
                <Card className="divide-y divide-border">
                  {samples.map((n) => (
                    <div key={n.batchId} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="font-semibold">{n.title}</p>
                        <p className="text-sm text-muted-foreground">
                          {EVENT_TYPE_LABELS[n.eventType] ?? n.eventType} · {formatDateTime(n.createdAt)} · {n.count} хүлээн авагч
                        </p>
                        {n.statusNote && <p className="text-sm text-destructive">{truncate(n.statusNote, 160)}</p>}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <LinkButton href={`/management/notifications/history?batch=${encodeURIComponent(n.batchId)}`} variant="ghost" size="sm">
                          Дэлгэрэнгүй
                        </LinkButton>
                        {n.retryable && (
                          <ActionForm action={retryBatchAction.bind(null, n.batchId)}>
                            <SubmitButton size="sm" variant="outline">
                              Дахин илгээх
                            </SubmitButton>
                          </ActionForm>
                        )}
                      </div>
                    </div>
                  ))}
                </Card>
              ) : (
                <EmptyState title="Сүүлийн 30 хоногт амжилтгүй мэдэгдэл алга" />
              )}
            </>
          );
        }

        return (
          <>
            {header}
            {schedules.length ? (
              <Card className="divide-y divide-border">
                {schedules.map((s) => {
                  const st = SCHEDULE_STATUS[s.status] ?? SCHEDULE_STATUS.ACTIVE;
                  const live = s.status === "ACTIVE" || s.status === "PAUSED";
                  return (
                    <div key={s.id} className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{s.title}</p>
                          <Badge variant={st.variant}>{st.label}</Badge>
                        </div>
                        {s.body.trim() !== s.title.trim() && <p className="text-sm text-muted-foreground">{truncate(s.body, 120)}</p>}
                        <p className="mt-1 text-sm">
                          {repeatText(s)} · {s.recipients} хүлээн авагч · {isChannel(s.channel) ? CHANNEL_LABELS[s.channel] : s.channel}
                          {s.status === "ACTIVE" && s.nextRunAt ? ` · Дараагийнх: ${formatDateTime(s.nextRunAt)}` : ""}
                          {s.lastRunAt ? ` · Сүүлд: ${formatDateTime(s.lastRunAt)}` : ""}
                        </p>
                        <p className="text-sm text-muted-foreground">Үүсгэсэн: {s.createdBy?.fullName ?? "—"}</p>
                      </div>
                      {live && (
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <LinkButton href={`/management/notifications/${s.id}/edit`} variant="outline" size="sm">
                            Засах
                          </LinkButton>
                          <ActionForm action={scheduleStatusAction.bind(null, s.id, s.status === "ACTIVE" ? "PAUSE" : "RESUME")}>
                            <SubmitButton size="sm" variant="outline">
                              {s.status === "ACTIVE" ? "Түр зогсоох" : "Үргэлжлүүлэх"}
                            </SubmitButton>
                          </ActionForm>
                          <ActionForm action={runScheduleNowAction.bind(null, s.id)}>
                            <SubmitButton size="sm" variant="outline">
                              Одоо нэг удаа илгээх
                            </SubmitButton>
                          </ActionForm>
                          <ActionForm action={scheduleStatusAction.bind(null, s.id, "CANCEL")}>
                            <SubmitButton size="sm" variant="ghost" className="text-destructive">
                              Цуцлах
                            </SubmitButton>
                          </ActionForm>
                        </div>
                      )}
                      {!live && (
                        <details className="shrink-0 text-sm">
                          <summary className="cursor-pointer text-destructive">Устгах</summary>
                          <ActionForm action={scheduleStatusAction.bind(null, s.id, "DELETE")} className="mt-2">
                            <SubmitButton size="sm" variant="outline" className="text-destructive">Тийм, бүр мөсөн устгах</SubmitButton>
                          </ActionForm>
                        </details>
                      )}
                    </div>
                  );
                })}
              </Card>
            ) : (
              <EmptyState title={tab === "recurring" ? "Давтамжтай мэдэгдэл алга" : "Товлосон мэдэгдэл алга"} text="«Мэдэгдэл илгээх» товчоор шинээр үүсгэнэ." />
            )}
          </>
        );
      }}
    </Page>
  );
}
