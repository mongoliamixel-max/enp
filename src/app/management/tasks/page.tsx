import type { Prisma } from "@prisma/client";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination, pageOf } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/alert";
import { formatDateTime, formatDue } from "@/lib/format";
import { OPEN_STATUSES, STATUS_LABELS, isAssigneeStatus } from "@/lib/constants";

export const generateMetadata = adminTitle("Ажлын удирдлага");
const PAGE_SIZE = 25;
type SP = { q?: string; status?: string; dept?: string; page?: string };

// Read-only organisation-wide overview for administrators. Changing a task
// stays with its manager (server rules in src/server/tasks.ts).
export default async function ManagementTasksPage({ searchParams }: { searchParams: Promise<SP> }) {
  await adminPage();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 60);
  const now = new Date();
  const and: Prisma.TaskWhereInput[] = [];
  if (q) and.push({ title: { contains: q } });
  if (sp.dept) and.push({ assignees: { some: { employee: { departmentId: sp.dept } } } });
  if (sp.status === "open") and.push({ status: "ACTIVE", assignees: { some: { status: { in: [...OPEN_STATUSES] } } } });
  if (sp.status === "overdue") and.push({ status: "ACTIVE", assignees: { some: { status: { in: [...OPEN_STATUSES] }, dueAt: { lt: now } } } });
  if (sp.status === "done") and.push({ status: "ACTIVE", assignees: { every: { status: { in: ["DONE", "CANCELLED"] } } } });
  if (sp.status === "cancelled") and.push({ status: "CANCELLED" });
  const where: Prisma.TaskWhereInput = and.length ? { AND: and } : {};
  const [total, departments] = await Promise.all([prisma.task.count({ where }), prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = pageOf(sp.page, pages);
  const tasks = await prisma.task.findMany({
    where,
    include: { creator: { select: { fullName: true } }, assignees: { include: { employee: { select: { fullName: true } } } } },
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  const qs = new URLSearchParams(Object.entries({ q, status: sp.status ?? "", dept: sp.dept ?? "" }).filter(([, v]) => v)).toString();
  const summary = (t: (typeof tasks)[number]) => {
    const live = t.assignees.filter((a) => a.status !== "CANCELLED");
    const done = live.filter((a) => a.status === "DONE").length;
    const overdue = live.some((a) => a.dueAt && a.dueAt < now && (OPEN_STATUSES as readonly string[]).includes(a.status));
    return { live, done, overdue };
  };

  return (
    <>
      <PageHeader title="Ажлын удирдлага" subtitle="Байгууллагын бүх даалгавар (зөвхөн харах). Өөрчлөлтийг хариуцсан менежер хийнэ." />
      <FilterBar
        action="/management/tasks"
        active={[q, sp.status, sp.dept].filter(Boolean).length}
        fields={[
          { type: "search", name: "q", label: "Даалгавар", value: q, placeholder: "Нэрээр хайх" },
          {
            type: "select",
            name: "status",
            label: "Төлөв",
            value: sp.status ?? "",
            options: [
              { value: "", label: "Бүгд" },
              { value: "open", label: "Явцтай" },
              { value: "overdue", label: "Хугацаа хэтэрсэн" },
              { value: "done", label: "Дууссан" },
              { value: "cancelled", label: "Цуцалсан" },
            ],
          },
          { type: "select", name: "dept", label: "Хэлтэс", value: sp.dept ?? "", options: [{ value: "", label: "Бүх хэлтэс" }, ...departments.map((d) => ({ value: d.id, label: d.name }))] },
        ]}
      />
      {!tasks.length ? (
        <EmptyState title="Даалгавар олдсонгүй" />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH>Даалгавар</TH>
                  <TH>Өгсөн</TH>
                  <TH>Хариуцагч</TH>
                  <TH>Хугацаа</TH>
                  <TH>Явц</TH>
                </TR>
              </THead>
              <TBody>
                {tasks.map((t) => {
                  const s = summary(t);
                  return (
                    <TR key={t.id}>
                      <TD>
                        <span className="font-semibold">{t.title}</span>
                        <span className="block text-[13px] text-muted-foreground">{formatDateTime(t.createdAt)}</span>
                      </TD>
                      <TD>{t.creator.fullName}</TD>
                      <TD className="max-w-xs">
                        <details open={s.live.length <= 2} className="[&:not([open])]:text-primary">
                          <summary className={s.live.length <= 2 ? "hidden" : "cursor-pointer"}>{s.live.length} хариуцагч</summary>
                          {s.live.map((a) => (
                          <span key={a.id} className="block text-[13px]">
                            {a.employee.fullName} — <span className="text-muted-foreground">{isAssigneeStatus(a.status) ? STATUS_LABELS[a.status] : a.status}</span>
                          </span>
                        ))}
                        </details>
                      </TD>
                      <TD className="whitespace-nowrap">{formatDue(t.deadline, now)}</TD>
                      <TD>
                        {t.status === "CANCELLED" ? (
                          <Badge variant="outline">Цуцалсан</Badge>
                        ) : s.overdue ? (
                          <Badge variant="destructive">Хэтэрсэн</Badge>
                        ) : (
                          <Badge variant={s.done === s.live.length && s.live.length ? "success" : "primary"}>
                            {s.done}/{s.live.length} дууссан
                          </Badge>
                        )}
                        {t.isTest && <Badge variant="outline" className="ml-1">Туршилт</Badge>}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
          <div className="space-y-2 md:hidden">
            {tasks.map((t) => {
              const s = summary(t);
              return (
                <Card key={t.id} className="p-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-semibold">{t.title}</p>
                    {t.status === "CANCELLED" ? <Badge variant="outline">Цуцалсан</Badge> : s.overdue ? <Badge variant="destructive">Хэтэрсэн</Badge> : <Badge variant="primary">{s.done}/{s.live.length}</Badge>}
                  </div>
                  <p className="text-[13px] text-muted-foreground">
                    {t.creator.fullName} · {formatDue(t.deadline, now)}
                  </p>
                  <p className="mt-1 text-sm">{s.live.map((a) => a.employee.fullName).join(", ")}</p>
                </Card>
              );
            })}
          </div>
        </>
      )}
      <Pagination page={page} pages={pages} total={total} base={`/management/tasks${qs ? `?${qs}` : ""}`} />
    </>
  );
}
