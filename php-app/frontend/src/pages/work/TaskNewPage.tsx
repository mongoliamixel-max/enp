// src/app/(app)/tasks/new/page.tsx
import { createTaskAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/ui/alert";
import { TaskForm } from "@/app/(app)/tasks/task-form";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";
import type { PickerPerson } from "./types";

export default function TaskNewPage() {
  useTitle("Шинэ даалгавар");
  // Server-filtered: active in Timely, assignable, inside this manager's scope.
  const state = useApi<{ people: PickerPerson[] }>("/api/tasks/new-form");
  return (
    <Page state={state}>
      {({ people }) => (
        <div className="max-w-2xl">
          <PageHeader title="Шинэ даалгавар" back="/tasks?tab=assigned" />
          {people.length ? (
            <TaskForm action={createTaskAction} people={people} submitLabel="Даалгавар өгөх" />
          ) : (
            <EmptyState title="Танд даалгавар өгөх ажилтан алга" text="Системийн админ таны хариуцах хэлтэс болон ажилтны Timely холболтыг шалгана." />
          )}
        </div>
      )}
    </Page>
  );
}
