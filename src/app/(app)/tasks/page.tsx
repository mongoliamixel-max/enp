import { requireUser } from "@/server/auth";
import { isManager } from "@/server/access";
import { myAssignments, tasksCreatedBy } from "@/server/tasks";
import { MyTaskCard, ManagedTaskCard } from "@/components/task-card";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import Link from "next/link";
import { cn } from "@/lib/utils";

export const metadata = { title: "Ажлууд" };

const MINE_FILTERS = [
  { key: "open", label: "Хийх" },
  { key: "done", label: "Дууссан" },
  { key: "cancelled", label: "Цуцалсан" },
] as const;
const ASSIGNED_FILTERS = [
  { key: "open", label: "Явцтай" },
  { key: "review", label: "Хянах" },
  { key: "done", label: "Дууссан" },
  { key: "cancelled", label: "Цуцалсан" },
] as const;

function Chips({ items, active, base }: { items: readonly { key: string; label: string }[]; active: string; base: string }) {
  return (
    <div className="mb-3 flex gap-2 no-scrollbar overflow-x-auto pb-1">
      {items.map((f) => (
        <Link
          key={f.key}
          href={`${base}filter=${f.key}`}
          aria-current={f.key === active ? "true" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-[13px] font-semibold whitespace-nowrap",
            f.key === active ? "border-primary bg-primary-soft text-primary" : "border-border bg-white text-muted-foreground",
          )}
        >
          {f.label}
        </Link>
      ))}
    </div>
  );
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string; filter?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const manager = isManager(user);
  const tab = manager && sp.tab === "assigned" ? "assigned" : "mine";

  if (tab === "assigned") {
    const filter = (ASSIGNED_FILTERS.find((f) => f.key === sp.filter)?.key ?? "open") as (typeof ASSIGNED_FILTERS)[number]["key"];
    const tasks = await tasksCreatedBy(user, filter);
    return (
      <>
        <PageHeader title="Ажлууд" action={<LinkButton href="/tasks/new" size="sm">+ Шинэ</LinkButton>} />
        <Tabs label="Ажлын жагсаалт" active="assigned" items={[{ key: "mine", label: "Надад", href: "/tasks" }, { key: "assigned", label: "Миний өгсөн", href: "/tasks?tab=assigned" }]} />
        <Chips items={ASSIGNED_FILTERS} active={filter} base="/tasks?tab=assigned&" />
        {tasks.length ? (
          <div className="space-y-2">{tasks.map((t) => <ManagedTaskCard key={t.id} t={t} />)}</div>
        ) : (
          <EmptyState title="Энд ажил алга" action={filter === "open" ? <LinkButton href="/tasks/new">Шинэ даалгавар өгөх</LinkButton> : undefined} />
        )}
      </>
    );
  }

  const filter = (MINE_FILTERS.find((f) => f.key === sp.filter)?.key ?? "open") as (typeof MINE_FILTERS)[number]["key"];
  const rows = await myAssignments(user.id, filter);
  return (
    <>
      <PageHeader title="Ажлууд" action={manager ? <LinkButton href="/tasks/new" size="sm">+ Шинэ</LinkButton> : undefined} />
      {manager && <Tabs label="Ажлын жагсаалт" active="mine" items={[{ key: "mine", label: "Надад", href: "/tasks" }, { key: "assigned", label: "Миний өгсөн", href: "/tasks?tab=assigned" }]} />}
      <Chips items={MINE_FILTERS} active={filter} base="/tasks?" />
      {rows.length ? (
        <div className="space-y-2">{rows.map((a) => <MyTaskCard key={a.id} a={a} />)}</div>
      ) : (
        <EmptyState title={filter === "open" ? "Одоогоор хийх ажил алга" : "Энд ажил алга"} />
      )}
    </>
  );
}
