import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth";
import { prisma } from "@/server/db";
import { assignableEmployees } from "@/server/access";
import { canManageTask } from "@/server/tasks";
import { updateTaskAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { shortName, toInputValue } from "@/lib/format";
import { TaskForm } from "../../task-form";

export const metadata = { title: "Даалгавар засах" };

export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const task = await prisma.task.findUnique({ where: { id }, include: { assignees: { include: { employee: true } } } });
  if (!task || task.status !== "ACTIVE" || !(await canManageTask(user, task))) notFound();
  const scoped = await assignableEmployees(user);
  const current = task.assignees.filter((a) => a.status !== "CANCELLED");
  // Keep current assignees visible even if they are no longer in the manager's scope.
  const people = [
    ...scoped.map((e) => ({ id: e.id, name: e.id === user.id ? `${shortName(e)} (би)` : shortName(e), detail: [e.department?.name, e.position].filter(Boolean).join(" · ") })),
    ...current.filter((a) => !scoped.some((e) => e.id === a.employeeId)).map((a) => ({ id: a.employeeId, name: shortName(a.employee), detail: a.employee.position ?? "" })),
  ];
  return (
    <>
      <PageHeader title="Даалгавар засах" back={`/tasks/${task.id}`} />
      <TaskForm
        action={updateTaskAction.bind(null, task.id)}
        people={people}
        initial={{ title: task.title, description: task.description ?? "", deadline: toInputValue(task.deadline), assignees: current.map((a) => a.employeeId) }}
        submitLabel="Хадгалах"
      />
    </>
  );
}
