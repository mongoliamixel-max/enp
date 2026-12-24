// src/app/(app)/requests/new/page.tsx
import { useSearchParams } from "react-router";
import { PageHeader } from "@/components/page-header";
import { formatDue } from "@/lib/format";
import { isRequestType } from "@/lib/constants";
import { RequestForm } from "@/app/(app)/requests/new/request-form";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

type Data = { tasks: { id: string; label: string; dueAt: Date | null; open: boolean }[] };

export default function RequestNewPage() {
  useTitle("Шинэ хүсэлт");
  const [sp] = useSearchParams();
  const state = useApi<Data>("/api/requests/form");
  const type = sp.get("type") ?? "";
  const a = sp.get("a") ?? "";
  return (
    <Page state={state}>
      {(d) => {
        const tasks = d.tasks.map((r) => ({ id: r.id, label: r.label, due: r.dueAt ? formatDue(r.dueAt) : "Хугацаагүй", open: r.open }));
        const initialAssignee = tasks.some((t) => t.id === a) ? a : "";
        return (
          <>
            <PageHeader title="Шинэ хүсэлт" back="/requests?tab=mine" />
            <RequestForm tasks={tasks} initialType={isRequestType(type) ? type : ""} initialAssignee={initialAssignee} />
          </>
        );
      }}
    </Page>
  );
}
