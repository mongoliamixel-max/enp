"use client";
import { useActionState } from "react";
import type { CodeState } from "@/app/actions/admin";
import { SubmitButton } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/alert";

/** Issues a single-use activation / reset code and shows it ONCE. */
export function CodePanel({ action, label, appUrl }: { action: (s: CodeState) => Promise<CodeState>; label: string; appUrl: string }) {
  const [state, formAction] = useActionState(action, null);
  return (
    <form action={formAction} className="space-y-3">
      {state?.ok && state.code ? (
        <div className="rounded-[var(--radius-md)] border border-primary/30 bg-primary-soft p-4 text-center">
          <p className="text-sm font-semibold text-primary">{state.message}</p>
          <p className="my-2 select-all font-mono text-3xl font-bold tracking-[0.15em]">{state.code}</p>
          <p className="text-sm text-muted-foreground">
            Нэг удаа, 72 цагийн дотор хүчинтэй. Ажилтанд биечлэн эсвэл найдвартай сувгаар өгнө. Timely ажилтан утасны дугаар, түр нууц үгээрээ нэвтэрч шинэ нууц үг сонгоно. Эсвэл <b>{appUrl}/activate</b> хаягаар орж идэвхжүүлнэ.
          </p>
          <p className="mt-2 text-sm text-muted-foreground">Энэ код дахин харагдахгүй.</p>
        </div>
      ) : null}
      {state && !state.ok && <Alert variant="error">{state.message}</Alert>}
      <SubmitButton variant={state?.ok ? "outline" : "default"} className="w-full" pendingText="Үүсгэж байна…">
        {state?.ok ? "Шинэ код үүсгэх" : label}
      </SubmitButton>
    </form>
  );
}
