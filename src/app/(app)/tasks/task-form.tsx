"use client";
import { useMemo, useRef, useState } from "react";
import type { ActionState } from "@/lib/action-state";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Textarea } from "@/components/ui/input";
import { DESCRIPTION_MAX, TITLE_MAX } from "@/lib/constants";
import { cn } from "@/lib/utils";

export type PickPerson = { id: string; name: string; detail: string };

const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DDTHH:mm" in Ulaanbaatar time (UTC+8), days ahead at the given hour. */
function ubInput(daysAhead: number, hour: number) {
  const ub = new Date(Date.now() + 8 * 3600_000);
  const d = new Date(Date.UTC(ub.getUTCFullYear(), ub.getUTCMonth(), ub.getUTCDate() + daysAhead, hour, 0));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(hour)}:00`;
}

export function TaskForm({
  action,
  people,
  initial,
  submitLabel,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  people: PickPerson[];
  initial?: { title: string; description: string; deadline: string; assignees: string[] };
  submitLabel: string;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(initial?.assignees ?? []));
  const [q, setQ] = useState("");
  const deadlineRef = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? people.filter((p) => `${p.name} ${p.detail}`.toLowerCase().includes(s)) : people;
  }, [q, people]);
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const quick = [
    { label: "Өнөөдөр 18:00", v: () => ubInput(0, 18) },
    { label: "Маргааш 18:00", v: () => ubInput(1, 18) },
    { label: "7 хоногийн дараа", v: () => ubInput(7, 18) },
  ];

  return (
    <ActionForm action={action} className="space-y-5">
      <Field label="Даалгаврын нэр" htmlFor="title">
        <Input id="title" name="title" required maxLength={TITLE_MAX} defaultValue={initial?.title} placeholder="Жишээ нь: Сарын тайлан бэлтгэх" />
      </Field>
      <Field label="Товч тайлбар (заавал биш)" htmlFor="description">
        <Textarea id="description" name="description" maxLength={DESCRIPTION_MAX} defaultValue={initial?.description} />
      </Field>
      <Field label="Дуусах хугацаа" htmlFor="deadline" hint="Хоосон орхивол хугацаагүй.">
        <Input id="deadline" name="deadline" type="datetime-local" ref={deadlineRef} defaultValue={initial?.deadline} />
        <div className="mt-2 flex flex-wrap gap-2">
          {quick.map((x) => (
            <button
              key={x.label}
              type="button"
              onClick={() => {
                if (deadlineRef.current) deadlineRef.current.value = x.v();
              }}
              className="min-h-11 rounded-full border border-border bg-white px-4 text-[15px] font-semibold"
            >
              {x.label}
            </button>
          ))}
        </div>
      </Field>

      <fieldset>
        <legend className="mb-1.5 text-[15px] font-semibold">
          Хариуцах ажилтан <span className="font-normal text-muted-foreground">({selected.size} сонгосон)</span>
        </legend>
        {people.length > 6 && <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Нэрээр хайх" aria-label="Ажилтан хайх" className="mb-2" />}
        {[...selected].map((id) => (
          <input key={id} type="hidden" name="assignees" value={id} />
        ))}
        <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-[var(--radius-md)] border border-border bg-white">
          {shown.map((p) => {
            const on = selected.has(p.id);
            return (
              <li key={p.id}>
                <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(p.id)} className={cn("flex min-h-14 w-full items-center gap-3 px-4 text-left", on && "bg-primary-soft")}>
                  <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border-2", on ? "border-primary bg-primary text-white" : "border-[#bdbdbd]")} aria-hidden>
                    {on && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5">
                        <path d="m5 12 5 5 9-10" />
                      </svg>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold">{p.name}</span>
                    {p.detail && <span className="block truncate text-sm text-muted-foreground">{p.detail}</span>}
                  </span>
                </button>
              </li>
            );
          })}
          {!shown.length && <li className="px-4 py-4 text-[15px] text-muted-foreground">Ажилтан олдсонгүй.</li>}
        </ul>
      </fieldset>

      <SubmitButton className="w-full" size="lg" pendingText="Хадгалж байна…">
        {submitLabel}
      </SubmitButton>
    </ActionForm>
  );
}
