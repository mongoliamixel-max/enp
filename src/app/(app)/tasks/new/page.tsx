import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth";
import { isManager } from "@/server/access";
import { pickerPeople } from "@/server/directory";
import { createTaskAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/ui/alert";
import { TaskForm } from "../task-form";

export const metadata = { title: "Шинэ даалгавар" };

export default async function NewTaskPage() {
  const user = await requireUser();
  if (!isManager(user)) notFound();
  // Server-filtered: active in Timely, assignable, inside this manager's scope.
  const people = (await pickerPeople(user, "assign")).map((p) => (p.id === user.id ? { ...p, name: `${p.name} (би)` } : p));
  return (
    <div className="max-w-2xl">
      <PageHeader title="Шинэ даалгавар" back="/tasks?tab=assigned" />
      {people.length ? (
        <TaskForm action={createTaskAction} people={people} submitLabel="Даалгавар өгөх" />
      ) : (
        <EmptyState title="Танд даалгавар өгөх ажилтан алга" text="Системийн админ таны хариуцах хэлтэс болон ажилтны Timely холболтыг шалгана." />
      )}
    </div>
  );
}
