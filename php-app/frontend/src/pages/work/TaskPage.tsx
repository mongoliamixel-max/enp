// src/app/(app)/tasks/[id]/page.tsx
import { useParams } from "react-router";
import { cancelTaskAction, changeStatusAction, reviewAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { OverdueBadge, StatusBadge } from "@/components/status-badge";
import { TaskMainAction } from "@/components/task-action";
import { formatDateTime, formatDue, shortName } from "@/lib/format";
import { NOTE_MAX, OPEN_STATUSES, TASK_EVENT_LABELS, isAssigneeStatus } from "@/lib/constants";
import { isOverdue } from "@/lib/task-utils";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";
import type { Person } from "./types";

type A = {
  id: string;
  employeeId: string;
  status: string;
  dueAt: Date | null;
  completionNote: string | null;
  reviewStatus: string | null;
  reviewNote: string | null;
  employee: (Person & { id: string; position: string | null }) | null;
};
type Data = {
  userId: string;
  canManage: boolean;
  mine: A | null;
  task: {
    id: string;
    title: string;
    description: string | null;
    status: string;
    cancelReason: string | null;
    deadline: Date | null;
    createdAt: Date;
    creator: Person;
    assignees: A[];
    events: { id: string; action: string; note: string | null; createdAt: Date; actor: Person | null }[];
  };
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-base">{children}</dd>
    </div>
  );
}

export default function TaskPage() {
  const { id = "" } = useParams();
  const state = useApi<Data>(`/api/tasks/${encodeURIComponent(id)}`);
  useTitle(state.data?.task.title ?? "Даалгавар");
  return (
    <Page state={state}>
      {({ task, mine, canManage, userId }) => {
        const cancelled = task.status === "CANCELLED";
        const myOpen = mine && !cancelled && (OPEN_STATUSES as readonly string[]).includes(mine.status);
        const people = task.assignees.filter((a) => a.status !== "CANCELLED" || cancelled);
        return (
          <>
            <PageHeader title={task.title} back={canManage && !mine ? "/tasks?tab=assigned" : "/tasks"} />

            {cancelled && (
              <Alert variant="warning" className="mb-4">
                Энэ даалгавар цуцлагдсан.{task.cancelReason ? ` Шалтгаан: ${task.cancelReason}` : ""}
              </Alert>
            )}

            {mine && (
              <Card className="mb-4 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={mine.status} />
                  {isOverdue(mine) && !cancelled && <OverdueBadge />}
                  {mine.reviewStatus === "APPROVED" && <Badge variant="success">Хүлээн зөвшөөрсөн</Badge>}
                </div>
                <p className="mt-2 text-[15px] text-muted-foreground">Дуусах хугацаа: <span className="font-semibold text-foreground">{formatDue(mine.dueAt)}</span></p>
                {mine.reviewNote && <p className="mt-2 rounded-[var(--radius-md)] bg-muted px-3 py-2 text-[15px]">Менежерийн тэмдэглэл: {mine.reviewNote}</p>}
                {mine.completionNote && <p className="mt-2 text-[15px]">Миний тэмдэглэл: {mine.completionNote}</p>}
                {myOpen && isAssigneeStatus(mine.status) && (
                  <div className="mt-4">
                    <TaskMainAction status={mine.status} action={changeStatusAction.bind(null, mine.id)} full />
                  </div>
                )}
                {mine && !cancelled && mine.status !== "CANCELLED" && (
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {myOpen && (
                      <LinkButton href={`/requests/new?type=EXTEND_DEADLINE&a=${mine.id}`} variant="outline">
                        Хугацаа сунгуулах
                      </LinkButton>
                    )}
                    <LinkButton href={`/requests/new?type=ISSUE&a=${mine.id}`} variant="outline">
                      Асуудал мэдэгдэх
                    </LinkButton>
                  </div>
                )}
              </Card>
            )}

            <Card className="p-4">
              <dl className="divide-y divide-border">
                {!mine && <Row label="Дуусах хугацаа">{formatDue(task.deadline)}</Row>}
                <Row label="Өгсөн">{shortName(task.creator)}</Row>
                <Row label="Өгсөн огноо">{formatDateTime(task.createdAt)}</Row>
                {task.description && (
                  <Row label="Тайлбар">
                    <span className="whitespace-pre-wrap">{task.description}</span>
                  </Row>
                )}
              </dl>
            </Card>

            {canManage && (
              <>
                <SectionTitle count={people.length}>Хариуцагчид</SectionTitle>
                <div className="space-y-3">
                  {people.map((a) => (
                    <Card key={a.id} className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold">{a.employee ? shortName(a.employee) : ""}{a.employeeId === userId ? " (би)" : ""}</p>
                          {a.employee?.position && <p className="text-sm text-muted-foreground">{a.employee.position}</p>}
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <StatusBadge status={a.status} />
                          {isOverdue(a) && !cancelled && <OverdueBadge />}
                          {a.reviewStatus === "APPROVED" && <Badge variant="success">Хүлээн зөвшөөрсөн</Badge>}
                        </div>
                      </div>
                      <p className="mt-1 text-[15px] text-muted-foreground">Хугацаа: {formatDue(a.dueAt)}</p>
                      {a.completionNote && <p className="mt-2 rounded-[var(--radius-md)] bg-muted px-3 py-2 text-[15px]">{a.completionNote}</p>}
                      {a.status === "DONE" && !a.reviewStatus && !cancelled && (
                        <div className="mt-3 grid grid-cols-2 gap-2">
                          <ActionForm action={reviewAction.bind(null, a.id)}>
                            <input type="hidden" name="decision" value="APPROVE" />
                            <SubmitButton className="w-full">Хүлээн авах</SubmitButton>
                          </ActionForm>
                          <Sheet trigger="Дахин хийлгэх" triggerClassName="w-full" title="Дахин хийлгэх үү?" description="Юуг засах шаардлагатайг товч бичнэ үү.">
                            <ActionForm action={reviewAction.bind(null, a.id)} className="space-y-3">
                              <input type="hidden" name="decision" value="RETURN" />
                              <Label htmlFor={`ret-${a.id}`}>Тэмдэглэл</Label>
                              <Textarea id={`ret-${a.id}`} name="note" maxLength={NOTE_MAX} />
                              <SubmitButton className="w-full">Буцаах</SubmitButton>
                            </ActionForm>
                          </Sheet>
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
                {!cancelled && (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <LinkButton href={`/tasks/${task.id}/edit`} variant="outline">
                      Засах
                    </LinkButton>
                    <Sheet trigger="Цуцлах" triggerClassName="w-full text-destructive" title="Даалгаврыг цуцлах уу?" description="Дуусаагүй ажилтнуудад цуцалсан тухай мэдэгдэл очно.">
                      <ActionForm action={cancelTaskAction.bind(null, task.id)} className="space-y-3">
                        <Label htmlFor="reason">Шалтгаан (заавал биш)</Label>
                        <Textarea id="reason" name="reason" maxLength={NOTE_MAX} />
                        <SubmitButton variant="destructive" className="w-full">
                          Тийм, цуцлах
                        </SubmitButton>
                      </ActionForm>
                    </Sheet>
                  </div>
                )}
              </>
            )}

            {task.events.length > 0 && (
              <>
                <SectionTitle>Түүх</SectionTitle>
                <Card className="p-4">
                  <ol className="space-y-3">
                    {task.events.map((e) => (
                      <li key={e.id} className="text-[15px]">
                        <span className="font-semibold">{TASK_EVENT_LABELS[e.action] ?? e.action}</span>
                        {e.actor && <span className="text-muted-foreground"> · {shortName(e.actor)}</span>}
                        <span className="block text-sm text-muted-foreground">{formatDateTime(e.createdAt)}</span>
                        {e.note && <span className="block text-[15px]">{e.note}</span>}
                      </li>
                    ))}
                  </ol>
                </Card>
              </>
            )}
          </>
        );
      }}
    </Page>
  );
}
