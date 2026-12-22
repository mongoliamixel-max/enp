import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth";
import { assignableEmployees, isManager } from "@/server/access";
import { createTaskAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/ui/alert";
import { shortName } from "@/lib/format";
import { TaskForm } from "../task-form";

export const metadata = { title: "Шинэ даалгавар" };

export default async function NewTaskPage() {
  const user = await requireUser();
  if (!isManager(user)) notFound();
  const people = (await assignableEmployees(user)).map((e) => ({
    id: e.id,
    name: e.id === user.id ? `${shortName(e)} (би)` : shortName(e),
    detail: [e.department?.name, e.position].filter(Boolean).join(" · "),
  }));
  return (
    <>
      <PageHeader title="Шинэ даалгавар" back="/tasks?tab=assigned" />
      {people.length ? (
        <TaskForm action={createTaskAction} people={people} submitLabel="Даалгавар өгөх" />
      ) : (
        <EmptyState title="Танд даалгавар өгөх ажилтан алга" text="Системийн админ таны хариуцах хэлтсийг тохируулна." />
      )}
    </>
  );
}
