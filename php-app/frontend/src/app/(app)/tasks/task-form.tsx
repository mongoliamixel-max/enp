"use client";
import { useRef } from "react";
import type { ActionState } from "@/lib/action-state";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Textarea } from "@/components/ui/input";
import { DESCRIPTION_MAX, TITLE_MAX } from "@/lib/constants";
import { EmployeePicker, type PickPerson } from "@/components/employee-picker";

export type { PickPerson };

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
  const deadlineRef = useRef<HTMLInputElement>(null);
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

      <EmployeePicker name="assignees" label="Хариуцах ажилтан" people={people} defaultSelected={initial?.assignees ?? []} required hint="Нэрээр хайж, олон ажилтан сонгож болно." />

      <SubmitButton className="w-full" size="lg" pendingText="Хадгалж байна…">
        {submitLabel}
      </SubmitButton>
    </ActionForm>
  );
}
