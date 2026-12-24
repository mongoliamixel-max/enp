"use client";
import type { ActionState } from "@/lib/action-state";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Textarea, Label } from "@/components/ui/input";
import { NEXT_ACTION, NOTE_MAX, type AssigneeStatus } from "@/lib/constants";

type Action = (s: ActionState, fd: FormData) => Promise<ActionState>;

/** The single main action for the assignee: accept → start → finish (finish asks for an optional note). */
export function TaskMainAction({ status, action, full = false }: { status: AssigneeStatus; action: Action; full?: boolean }) {
  const next = NEXT_ACTION[status];
  if (!next) return null;
  if (next.to === "DONE") {
    return (
      <Sheet trigger={next.label} triggerVariant="default" triggerClassName={full ? "w-full" : ""} title="Ажлыг дуусгах уу?" description="Шаардлагатай бол товч тэмдэглэл үлдээж болно.">
        <ActionForm action={action} className="space-y-3">
          <input type="hidden" name="to" value="DONE" />
          <div>
            <Label htmlFor="done-note">Тэмдэглэл (заавал биш)</Label>
            <Textarea id="done-note" name="note" maxLength={NOTE_MAX} placeholder="Жишээ нь: Тайланг имэйлээр илгээсэн" />
          </div>
          <SubmitButton className="w-full">Дуусгасан гэж тэмдэглэх</SubmitButton>
        </ActionForm>
      </Sheet>
    );
  }
  return (
    <ActionForm action={action} className={full ? "w-full" : ""}>
      <input type="hidden" name="to" value={next.to} />
      <SubmitButton className={full ? "w-full" : ""}>{next.label}</SubmitButton>
    </ActionForm>
  );
}
