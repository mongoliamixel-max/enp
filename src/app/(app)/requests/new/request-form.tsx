"use client";
import { useState } from "react";
import { createRequestAction } from "@/app/actions/work";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { DESCRIPTION_MAX, REQUEST_TYPES, REQUEST_TYPE_HINTS, REQUEST_TYPE_LABELS, type RequestType } from "@/lib/constants";
import { cn } from "@/lib/utils";

type TaskOption = { id: string; label: string; due: string; open: boolean };

export function RequestForm({ tasks, initialType, initialAssignee }: { tasks: TaskOption[]; initialType: RequestType | ""; initialAssignee: string }) {
  const [type, setType] = useState<RequestType | "">(initialType);
  const needsTask = type === "EXTEND_DEADLINE" || type === "CHANGE_TASK";
  const options = type === "EXTEND_DEADLINE" ? tasks.filter((t) => t.open) : tasks;
  return (
    <ActionForm action={createRequestAction} className="space-y-5">
      <fieldset>
        <legend className="mb-1.5 text-[15px] font-semibold">Хүсэлтийн төрөл</legend>
        <div className="space-y-2">
          {REQUEST_TYPES.map((t) => (
            <label
              key={t}
              className={cn(
                "flex min-h-16 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] border bg-white px-4 py-3",
                type === t ? "border-primary bg-primary-soft" : "border-border",
              )}
            >
              <input type="radio" name="type" value={t} checked={type === t} onChange={() => setType(t)} className="h-5 w-5 accent-[#772C7C]" required />
              <span>
                <span className="block font-semibold">{REQUEST_TYPE_LABELS[t]}</span>
                <span className="block text-sm text-muted-foreground">{REQUEST_TYPE_HINTS[t]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {type && (
        <>
          <Field label={needsTask ? "Аль ажлын тухай вэ?" : "Холбоотой ажил (заавал биш)"} htmlFor="assigneeId">
            {options.length ? (
              <Select id="assigneeId" name="assigneeId" defaultValue={initialAssignee} required={needsTask} key={type}>
                <option value="">{needsTask ? "Ажлаа сонгоно уу" : "Ажилтай холбоогүй"}</option>
                {options.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} — {t.due}
                  </option>
                ))}
              </Select>
            ) : (
              <p className="rounded-[var(--radius-md)] bg-muted px-4 py-3 text-[15px] text-muted-foreground">Танд одоогоор идэвхтэй ажил алга.</p>
            )}
          </Field>
          {type === "EXTEND_DEADLINE" && (
            <Field label="Шинэ дуусах хугацаа" htmlFor="requestedDueAt">
              <Input id="requestedDueAt" name="requestedDueAt" type="datetime-local" required />
            </Field>
          )}
          <Field label="Тайлбар" htmlFor="body" hint="Юу хэрэгтэй, яагаад гэдгээ товч бичнэ үү.">
            <Textarea id="body" name="body" required minLength={3} maxLength={DESCRIPTION_MAX} />
          </Field>
          <SubmitButton className="w-full" size="lg" pendingText="Илгээж байна…">
            Хүсэлт илгээх
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
