// src/app/(app)/tasks/page.tsx
import Link from "next/link";
import { useSearchParams } from "react-router";
import { MyTaskCard, ManagedTaskCard } from "@/components/task-card";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useApi } from "@/api/use-api";
import { useSession } from "@/session";
import { Page, useTitle } from "@/pages/page-kit";
import type { Assignment, ManagedTask } from "./types";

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

type Data = { tab: "mine"; filter: string; rows: Assignment[] } | { tab: "assigned"; filter: string; tasks: ManagedTask[] };

export default function TasksPage() {
  useTitle("Ажлууд");
  const { user } = useSession();
  const manager = Boolean(user?.isManager);
  const [sp] = useSearchParams();
  const q = new URLSearchParams();
  if (sp.get("tab")) q.set("tab", sp.get("tab")!);
  if (sp.get("filter")) q.set("filter", sp.get("filter")!);
  const state = useApi<Data>(`/api/tasks?${q}`);
  const tabs = (active: string) => (
    <Tabs label="Ажлын жагсаалт" active={active} items={[{ key: "mine", label: "Надад", href: "/tasks" }, { key: "assigned", label: "Миний өгсөн", href: "/tasks?tab=assigned" }]} />
  );
  return (
    <Page state={state}>
      {(d) =>
        d.tab === "assigned" ? (
          <>
            <PageHeader title="Ажлууд" action={<LinkButton href="/tasks/new" size="sm">+ Шинэ</LinkButton>} />
            {tabs("assigned")}
            <Chips items={ASSIGNED_FILTERS} active={d.filter} base="/tasks?tab=assigned&" />
            {d.tasks.length ? (
              <div className="space-y-2">{d.tasks.map((t) => <ManagedTaskCard key={t.id} t={t} />)}</div>
            ) : (
              <EmptyState title="Энд ажил алга" action={d.filter === "open" ? <LinkButton href="/tasks/new">Шинэ даалгавар өгөх</LinkButton> : undefined} />
            )}
          </>
        ) : (
          <>
            <PageHeader title="Ажлууд" action={manager ? <LinkButton href="/tasks/new" size="sm">+ Шинэ</LinkButton> : undefined} />
            {manager && tabs("mine")}
            <Chips items={MINE_FILTERS} active={d.filter} base="/tasks?" />
            {d.rows.length ? (
              <div className="space-y-2">{d.rows.map((a) => <MyTaskCard key={a.id} a={a} />)}</div>
            ) : (
              <EmptyState title={d.filter === "open" ? "Одоогоор хийх ажил алга" : "Энд ажил алга"} />
            )}
          </>
        )
      }
    </Page>
  );
}
