// src/app/(app)/tasks/[id]/edit/page.tsx
import { useParams } from "react-router";
import { updateTaskAction } from "@/app/actions/work";
import { PageHeader } from "@/components/page-header";
import { toInputValue } from "@/lib/format";
import { TaskForm } from "@/app/(app)/tasks/task-form";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";
import type { PickerPerson } from "./types";

type Data = { task: { id: string; title: string; description: string; deadline: Date | null }; people: PickerPerson[]; assignees: string[] };

export default function TaskEditPage() {
  useTitle("Даалгавар засах");
  const { id = "" } = useParams();
  const state = useApi<Data>(`/api/tasks/${encodeURIComponent(id)}/edit-form`);
  return (
    <Page state={state}>
      {({ task, people, assignees }) => (
        <div className="max-w-2xl">
          <PageHeader title="Даалгавар засах" back={`/tasks/${task.id}`} />
          <TaskForm
            action={updateTaskAction.bind(null, task.id)}
            people={people}
            initial={{ title: task.title, description: task.description, deadline: toInputValue(task.deadline), assignees }}
            submitLabel="Хадгалах"
          />
        </div>
      )}
    </Page>
  );
}
