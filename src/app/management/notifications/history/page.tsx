import type { Prisma } from "@prisma/client";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { retryBatchAction, retryNotificationAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination, pageOf } from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { formatDateTime, parseInputDateTime, truncate } from "@/lib/format";
import { EVENT_TYPE_LABELS, NOTIFICATION_STATUS, RULE_LABELS } from "@/lib/employee-status";
import { CenterTabs } from "../center-tabs";

export const generateMetadata = adminTitle("Илгээсэн түүх");
const PAGE_SIZE = 25;
type SP = { from?: string; to?: string; q?: string; dept?: string; type?: string; status?: string; channel?: string; batch?: string; page?: string };
const CHANNEL_NAMES: Record<string, string> = { TIMELY: "Timely", WEB_PUSH: "Web Push" };

const TYPE_FILTERS: Record<string, Prisma.NotificationWhereInput> = {
  manual: { eventType: "MANUAL" },
  scheduled: { eventType: "SCHEDULED" },
  attendance: { eventType: { in: ["ATTENDANCE_CHECK_IN", "ATTENDANCE_CHECK_OUT"] } },
  task: { eventType: { startsWith: "TASK_" } },
  request: { eventType: { startsWith: "REQUEST_" } },
  test: { eventType: "TEST" },
};

/** One badge for a whole send: the "worst" state wins so problems stay visible. */
function batchStatus(counts: Record<string, number>) {
  const order = ["FAILED", "QUEUED", "SENDING", "SENT", "SIMULATED", "SKIPPED", "CANCELLED"];
  const present = order.filter((k) => counts[k]);
  if (!present.length) return { key: "QUEUED", partial: false };
  const key = present[0] === "SENDING" ? "QUEUED" : present[0];
  return { key, partial: present.length > 1 };
}

export default async function HistoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  await adminPage();
  const sp = await searchParams;
  if (sp.batch) return <BatchDetail batchId={sp.batch.slice(0, 100)} />;

  const from = sp.from ? parseInputDateTime(`${sp.from}T00:00`) : null;
  const to = sp.to ? parseInputDateTime(`${sp.to}T23:59`) : null;
  const q = (sp.q ?? "").trim().slice(0, 60);
  const and: Prisma.NotificationWhereInput[] = [{ batchId: { not: null } }];
  if (from || to) and.push({ createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
  if (q) and.push({ employee: { fullName: { contains: q } } });
  if (sp.dept) and.push({ employee: { departmentId: sp.dept } });
  if (sp.type && TYPE_FILTERS[sp.type]) and.push(TYPE_FILTERS[sp.type]);
  if (sp.status === "SENT") and.push({ status: "SENT" });
  else if (sp.status === "QUEUED") and.push({ status: { in: ["QUEUED", "SENDING"] } });
  else if (sp.status && NOTIFICATION_STATUS[sp.status]) and.push({ status: sp.status });
  if (sp.channel === "TIMELY" || sp.channel === "WEB_PUSH") and.push({ channel: sp.channel });
  const where: Prisma.NotificationWhereInput = { AND: and };

  const [allGroups, departments, scheduledCount] = await Promise.all([
    prisma.notification.groupBy({ by: ["batchId"], where, _max: { createdAt: true }, orderBy: { _max: { createdAt: "desc" } }, take: 2000 }),
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.scheduledNotification.count({ where: { status: "ACTIVE" } }),
  ]);
  const total = allGroups.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = pageOf(sp.page, pages);
  const batchIds = allGroups.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((g) => g.batchId!);

  const [samples, statusRows, timeRows] = batchIds.length
    ? await Promise.all([
        prisma.notification.findMany({ where: { batchId: { in: batchIds } }, distinct: ["batchId"], orderBy: { createdAt: "asc" }, select: { batchId: true, title: true, eventType: true, source: true, automationKey: true, scheduleId: true, scheduledFor: true, createdById: true, createdAt: true } }),
        prisma.notification.groupBy({ by: ["batchId", "status"], where: { batchId: { in: batchIds } }, _count: { _all: true } }),
        prisma.notification.groupBy({ by: ["batchId"], where: { batchId: { in: batchIds } }, _max: { sentAt: true }, _count: { _all: true } }),
      ])
    : [[], [], []];
  // One person may have a Timely AND a Web Push row: count people, and list the channels.
  const people = batchIds.length ? await prisma.notification.groupBy({ by: ["batchId", "employeeId", "channel"], where: { batchId: { in: batchIds } } }) : [];
  const peopleOf = new Map<string, { ids: Set<string>; channels: Set<string> }>();
  for (const r of people) {
    const m = peopleOf.get(r.batchId!) ?? { ids: new Set<string>(), channels: new Set<string>() };
    m.ids.add(r.employeeId);
    m.channels.add(r.channel);
    peopleOf.set(r.batchId!, m);
  }
  const failures = batchIds.length
    ? await prisma.notification.findMany({ where: { batchId: { in: batchIds }, status: { in: ["FAILED", "SKIPPED"] } }, distinct: ["batchId"], orderBy: { updatedAt: "desc" }, select: { batchId: true, statusNote: true, status: true, retryable: true } })
    : [];
  const creatorIds = [...new Set(samples.map((s) => s.createdById).filter((x): x is string => Boolean(x)))];
  const creators = new Map((await prisma.employee.findMany({ where: { id: { in: creatorIds } }, select: { id: true, fullName: true } })).map((e) => [e.id, e.fullName]));
  const scheduleIds = [...new Set(samples.map((s) => s.scheduleId).filter((x): x is string => Boolean(x)))];
  const schedules = new Map((await prisma.scheduledNotification.findMany({ where: { id: { in: scheduleIds } }, select: { id: true, repeat: true } })).map((s) => [s.id, s.repeat]));

  const sampleOf = new Map(samples.map((s) => [s.batchId!, s]));
  const statusOf = new Map<string, Record<string, number>>();
  for (const r of statusRows) {
    const m = statusOf.get(r.batchId!) ?? {};
    m[r.status] = r._count._all;
    statusOf.set(r.batchId!, m);
  }
  const timeOf = new Map(timeRows.map((r) => [r.batchId!, r]));
  const failOf = new Map(failures.map((f) => [f.batchId!, f]));

  const rows = batchIds.flatMap((id) => {
    const s = sampleOf.get(id);
    if (!s) return [];
    const counts = statusOf.get(id) ?? {};
    const st = batchStatus(counts);
    const ruleName = s.automationKey ? RULE_LABELS[s.automationKey]?.name ?? s.automationKey : s.scheduleId ? (schedules.get(s.scheduleId) === "ONCE" ? "Нэг удаагийн товлолт" : "Давтамжтай товлолт") : s.source === "AUTOMATION" ? "Ажлын автомат мэдэгдэл" : "—";
    const fail = failOf.get(id);
    return [
      {
        id,
        title: s.title,
        type: EVENT_TYPE_LABELS[s.eventType] ?? s.eventType,
        recipients: peopleOf.get(id)?.ids.size ?? timeOf.get(id)?._count._all ?? 0,
        channels: [...(peopleOf.get(id)?.channels ?? [])].map((c) => CHANNEL_NAMES[c] ?? c).join(" + "),
        scheduledFor: s.scheduledFor,
        submittedAt: timeOf.get(id)?._max.sentAt ?? null,
        status: NOTIFICATION_STATUS[st.key] ?? NOTIFICATION_STATUS.QUEUED,
        partial: st.partial,
        counts,
        reason: fail?.statusNote ?? null,
        retryable: Boolean(counts.FAILED && fail?.status === "FAILED" && fail.retryable),
        rule: ruleName,
        creator: s.createdById ? creators.get(s.createdById) ?? "—" : "Систем",
      },
    ];
  });

  const activeFilters = [sp.from, sp.to, q, sp.dept, sp.type, sp.status, sp.channel].filter(Boolean).length;
  const qs = new URLSearchParams(Object.entries({ from: sp.from ?? "", to: sp.to ?? "", q, dept: sp.dept ?? "", type: sp.type ?? "", status: sp.status ?? "", channel: sp.channel ?? "" }).filter(([, v]) => v)).toString();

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
          { type: "date", name: "from", label: "Эхлэх огноо", value: sp.from ?? "" },
          { type: "date", name: "to", label: "Дуусах огноо", value: sp.to ?? "" },
          { type: "search", name: "q", label: "Ажилтан", value: q, placeholder: "Нэрээр" },
          { type: "select", name: "dept", label: "Хэлтэс", value: sp.dept ?? "", options: [{ value: "", label: "Бүх хэлтэс" }, ...departments.map((d) => ({ value: d.id, label: d.name }))] },
          {
            type: "select",
            name: "type",
            label: "Төрөл",
            value: sp.type ?? "",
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
            value: sp.status ?? "",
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
          { type: "select", name: "channel", label: "Суваг", value: sp.channel ?? "", options: [{ value: "", label: "Бүгд" }, { value: "TIMELY", label: "Timely" }, { value: "WEB_PUSH", label: "Web Push" }] },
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
}

async function BatchDetail({ batchId }: { batchId: string }) {
  const items = await prisma.notification.findMany({
    where: { batchId },
    select: {
      id: true,
      title: true,
      body: true,
      eventType: true,
      status: true,
      statusNote: true,
      retryable: true,
      sentAt: true,
      scheduledFor: true,
      createdAt: true,
      recipientCount: true,
      duplicate: true,
      channel: true,
      deviceCount: true,
      acceptedCount: true,
      inboxId: true,
      employee: { select: { fullName: true, isActive: true, department: { select: { name: true } } } },
    },
    orderBy: { createdAt: "asc" },
    take: 1000,
  });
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
  const inboxIds = [...new Set(items.map((i) => i.inboxId).filter((x): x is string => Boolean(x)))];
  const inbox = new Map((await prisma.inboxNotification.findMany({ where: { id: { in: inboxIds } }, select: { id: true, readAt: true, clickedAt: true } })).map((r) => [r.id, r]));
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
                  {i.inboxId && inbox.get(i.inboxId)?.clickedAt ? " · Дарсан" : i.inboxId && inbox.get(i.inboxId)?.readAt ? " · Апп дотор уншсан" : i.inboxId ? " · Уншаагүй" : ""}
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
}
