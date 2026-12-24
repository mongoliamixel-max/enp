import Link from "next/link";
import { Card } from "@/components/ui/card";
import { OverdueBadge, StatusBadge } from "@/components/status-badge";
import { TaskMainAction } from "@/components/task-action";
import { changeStatusAction } from "@/app/actions/work";
import { formatDue, shortName } from "@/lib/format";
import { isOverdue } from "@/lib/task-utils";
import { isAssigneeStatus, OPEN_STATUSES } from "@/lib/constants";
import { cn } from "@/lib/utils";

type Person = { fullName: string; firstName: string | null; lastName: string | null };

/** Card for an assignment of the current user: title, due, status, one main action. */
export function MyTaskCard({
  a,
}: {
  a: { id: string; status: string; dueAt: Date | null; task: { id: string; title: string; status: string; creator: Person } };
}) {
  const overdue = isOverdue(a);
  const status = isAssigneeStatus(a.status) ? a.status : "NEW";
  const open = (OPEN_STATUSES as readonly string[]).includes(a.status) && a.task.status === "ACTIVE";
  return (
    <Card className={cn("p-3", overdue && "border-destructive/40")}>
      <Link href={`/tasks/${a.task.id}`} className="block">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[15px] font-semibold leading-snug">{a.task.title}</h3>
          <StatusBadge status={a.status} />
        </div>
        <p className={cn("mt-1 text-[13px]", overdue ? "font-semibold text-destructive" : "text-muted-foreground")}>
          {overdue ? "Хугацаа хэтэрсэн · " : ""}
          {formatDue(a.dueAt)}
        </p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">Өгсөн: {shortName(a.task.creator)}</p>
      </Link>
      {open && (
        <div className="mt-3">
          <TaskMainAction status={status} action={changeStatusAction.bind(null, a.id)} full />
        </div>
      )}
    </Card>
  );
}

/** Card for a task the manager assigned: title, due, people, progress. */
export function ManagedTaskCard({
  t,
}: {
  t: { id: string; title: string; status: string; deadline: Date | null; assignees: { status: string; dueAt: Date | null; reviewStatus: string | null; employee: Person }[] };
}) {
  const people = t.assignees.filter((a) => a.status !== "CANCELLED");
  const done = people.filter((a) => a.status === "DONE").length;
  const toReview = people.filter((a) => a.status === "DONE" && !a.reviewStatus).length;
  const overdue = people.some((a) => isOverdue(a));
  const names = people.map((p) => shortName(p.employee));
  return (
    <Link href={`/tasks/${t.id}`} className="block">
      <Card className={cn("p-3", overdue && "border-destructive/40")}>
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[15px] font-semibold leading-snug">{t.title}</h3>
          {t.status === "CANCELLED" ? <StatusBadge status="CANCELLED" /> : overdue ? <OverdueBadge /> : toReview ? <StatusBadge status="DONE" /> : null}
        </div>
        <p className="mt-1 text-[13px] text-muted-foreground">{formatDue(t.deadline)}</p>
        <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
          {names.slice(0, 3).join(", ")}
          {names.length > 3 ? ` +${names.length - 3}` : ""}
        </p>
        {t.status !== "CANCELLED" && (
          <p className="mt-2 text-[13px] font-semibold">
            {done}/{people.length} дууссан{toReview ? <span className="text-primary"> · {toReview} хянах</span> : null}
          </p>
        )}
      </Card>
    </Link>
  );
}
