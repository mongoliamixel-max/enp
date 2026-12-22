import { requireUser } from "@/server/auth";
import { prisma } from "@/server/db";
import { PageHeader } from "@/components/page-header";
import { formatDue } from "@/lib/format";
import { isRequestType } from "@/lib/constants";
import { RequestForm } from "./request-form";

export const metadata = { title: "Шинэ хүсэлт" };

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<{ type?: string; a?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const rows = await prisma.taskAssignee.findMany({
    where: { employeeId: user.id, status: { not: "CANCELLED" }, task: { status: "ACTIVE" } },
    include: { task: { select: { title: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const tasks = rows.map((r) => ({ id: r.id, label: r.task.title, due: r.dueAt ? formatDue(r.dueAt) : "Хугацаагүй", open: r.status !== "DONE" }));
  const initialAssignee = tasks.some((t) => t.id === sp.a) ? sp.a! : "";
  return (
    <>
      <PageHeader title="Шинэ хүсэлт" back="/requests?tab=mine" />
      <RequestForm tasks={tasks} initialType={sp.type && isRequestType(sp.type) ? sp.type : ""} initialAssignee={initialAssignee} />
    </>
  );
}
