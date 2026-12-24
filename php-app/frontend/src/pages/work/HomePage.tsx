// src/app/(app)/page.tsx
import Link from "next/link";
import { MyTaskCard, ManagedTaskCard } from "@/components/task-card";
import { SectionTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { firstNameOf, formatToday } from "@/lib/format";
import { useApi } from "@/api/use-api";
import { useSession } from "@/session";
import { Page, useTitle } from "@/pages/page-kit";
import type { Assignment, ManagedTask } from "./types";

type Data = {
  urgent: Assignment[];
  rest: Assignment[];
  counts: { new: number; accepted: number; inProgress: number; doneWeek: number };
  review: ManagedTask[];
  pendingRequests: number;
};

function Stat({ label, value, href, highlight }: { label: string; value: number; href: string; highlight?: boolean }) {
  return (
    <Link href={href} className="flex min-h-16 flex-col justify-center rounded-[var(--radius-lg)] border border-border bg-white px-3 py-2">
      <span className={highlight && value > 0 ? "text-2xl font-bold text-primary" : "text-2xl font-bold"}>{value}</span>
      <span className="text-[14px] leading-tight text-muted-foreground">{label}</span>
    </Link>
  );
}

export default function HomePage() {
  useTitle("Нүүр");
  const { user } = useSession();
  const state = useApi<Data>("/api/home");
  const manager = Boolean(user?.isManager);
  return (
    <Page state={state}>
      {(d) => {
        const nothing = !d.urgent.length && !d.rest.length;
        return (
          <>
            <div className="mb-2 flex items-start justify-between gap-3">
              <div>
                <h1 className="text-[22px] font-bold">Сайн байна уу, {user ? firstNameOf(user) : ""}</h1>
                <p className="text-[13px] text-muted-foreground">{formatToday(new Date())}</p>
              </div>
            </div>

            {manager && (
              <LinkButton href="/tasks/new" className="mb-2 w-full">
                + Шинэ даалгавар
              </LinkButton>
            )}

            <div className="grid grid-cols-3 gap-2">
              <Stat label="Шинэ" value={d.counts.new} href="/tasks" highlight />
              <Stat label="Хийж байна" value={d.counts.inProgress + d.counts.accepted} href="/tasks" />
              <Stat label="7 хоногт дууссан" value={d.counts.doneWeek} href="/tasks?filter=done" />
            </div>

            {manager && d.pendingRequests > 0 && (
              <Link href="/requests" className="mt-2 flex min-h-11 items-center justify-between rounded-[var(--radius-lg)] border border-primary/30 bg-primary-soft px-4 font-semibold text-primary">
                <span>Танаас шийдвэр хүлээж буй хүсэлт</span>
                <span className="rounded-full bg-primary px-2.5 py-0.5 text-white">{d.pendingRequests}</span>
              </Link>
            )}

            {d.urgent.length > 0 && (
              <>
                <SectionTitle count={d.urgent.length}>Яаралтай</SectionTitle>
                <div className="space-y-2">
                  {d.urgent.map((a) => (
                    <MyTaskCard key={a.id} a={a} />
                  ))}
                </div>
              </>
            )}

            <SectionTitle count={d.rest.length || undefined} action={<Link href="/tasks" className="inline-flex min-h-11 items-center px-1 text-[13px] font-semibold text-primary">Бүгд</Link>}>
              Миний ажлууд
            </SectionTitle>
            {nothing ? (
              <EmptyState title="Одоогоор хийх ажил алга" text="Шинэ даалгавар ирэхэд Timely апп-аар мэдэгдэл очно." />
            ) : d.rest.length ? (
              <div className="space-y-2">
                {d.rest.map((a) => (
                  <MyTaskCard key={a.id} a={a} />
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground">Бусад ажил алга.</p>
            )}

            {manager && d.review.length > 0 && (
              <>
                <SectionTitle count={d.review.length}>Хянах ажлууд</SectionTitle>
                <div className="space-y-2">
                  {d.review.slice(0, 5).map((t) => (
                    <ManagedTaskCard key={t.id} t={t} />
                  ))}
                </div>
              </>
            )}
          </>
        );
      }}
    </Page>
  );
}
