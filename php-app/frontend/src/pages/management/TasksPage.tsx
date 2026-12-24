// src/app/management/tasks/page.tsx
// Read-only organisation-wide overview for administrators. Changing a task
// stays with its manager (server rules in app/Work/Tasks.php).
import { useSearchParams } from "react-router";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/alert";
import { formatDateTime, formatDue } from "@/lib/format";
import { OPEN_STATUSES, STATUS_LABELS, isAssigneeStatus } from "@/lib/constants";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

type TaskRow = {
  id: string;
  code: string;
  title: string;
  status: string;
  deadline: Date | null;
  isTest: boolean;
  createdAt: Date;
  creator: { fullName: string };
  assignees: { id: string; status: string; dueAt: Date | null; employee: { fullName: string } }[];
};
type Data = { total: number; page: number; pages: number; departments: { id: string; name: string }[]; tasks: TaskRow[] };

export default function ManagementTasksPage() {
  useTitle("Ажлын удирдлага");
  const [sp] = useSearchParams();
  const get = (k: string) => sp.get(k) ?? "";
  const q = get("q").trim().slice(0, 60);
  const qs = new URLSearchParams(Object.entries({ q, status: get("status"), dept: get("dept") }).filter(([, v]) => v)).toString();
  const apiQs = new URLSearchParams(Object.entries({ q, status: get("status"), dept: get("dept"), page: get("page") }).filter(([, v]) => v)).toString();
  const state = useApi<Data>(`/api/management/tasks${apiQs ? `?${apiQs}` : ""}`);
  const now = new Date();
  const summary = (t: TaskRow) => {
    const live = t.assignees.filter((a) => a.status !== "CANCELLED");
    const done = live.filter((a) => a.status === "DONE").length;
    const overdue = live.some((a) => a.dueAt && a.dueAt < now && (OPEN_STATUSES as readonly string[]).includes(a.status));
    return { live, done, overdue };
  };

  return (
    <Page state={state}>
      {({ total, page, pages, departments, tasks }) => (
        <>
          <PageHeader title="Ажлын удирдлага" subtitle="Байгууллагын бүх даалгавар (зөвхөн харах). Өөрчлөлтийг хариуцсан менежер хийнэ." />
          <FilterBar
            action="/management/tasks"
            active={[q, get("status"), get("dept")].filter(Boolean).length}
            fields={[
              { type: "search", name: "q", label: "Даалгавар", value: q, placeholder: "Нэрээр хайх" },
              {
                type: "select",
                name: "status",
                label: "Төлөв",
                value: get("status"),
                options: [
                  { value: "", label: "Бүгд" },
                  { value: "open", label: "Явцтай" },
                  { value: "overdue", label: "Хугацаа хэтэрсэн" },
                  { value: "done", label: "Дууссан" },
                  { value: "cancelled", label: "Цуцалсан" },
                ],
              },
              { type: "select", name: "dept", label: "Хэлтэс", value: get("dept"), options: [{ value: "", label: "Бүх хэлтэс" }, ...departments.map((d) => ({ value: d.id, label: d.name }))] },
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
      )}
    </Page>
  );
}
