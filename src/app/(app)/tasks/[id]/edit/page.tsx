import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth";
import { prisma } from "@/server/db";
import { pickerPeople } from "@/server/directory";
import { canManageTask } from "@/server/tasks";
import { updateTaskAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { toInputValue } from "@/lib/format";
import { TaskForm } from "../../task-form";

export const metadata = { title: "Даалгавар засах" };

export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const task = await prisma.task.findUnique({ where: { id }, include: { assignees: { include: { employee: true } } } });
  if (!task || task.status !== "ACTIVE" || !(await canManageTask(user, task))) notFound();
  const scoped = await pickerPeople(user, "assign");
  const current = task.assignees.filter((a) => a.status !== "CANCELLED");
  // Current assignees stay visible (and removable) even if they are no longer selectable.
  const people = [
    ...scoped.map((p) => (p.id === user.id ? { ...p, name: `${p.name} (би)` } : p)),
    ...current
      .filter((a) => !scoped.some((e) => e.id === a.employeeId))
      .map((a) => ({ id: a.employeeId, name: a.employee.fullName, department: null, departmentId: null, position: a.employee.position })),
  ];
  return (
    <div className="max-w-2xl">
      <PageHeader title="Даалгавар засах" back={`/tasks/${task.id}`} />
      <TaskForm
        action={updateTaskAction.bind(null, task.id)}
        people={people}
        initial={{ title: task.title, description: task.description ?? "", deadline: toInputValue(task.deadline), assignees: current.map((a) => a.employeeId) }}
        submitLabel="Хадгалах"
      />
    </div>
  );
}
