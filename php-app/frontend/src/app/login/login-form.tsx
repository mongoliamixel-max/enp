"use client";
import { useActionState } from "react";
import { ActivateForm } from "../activate/activate-form";
import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { loginAction } from "@/app/actions/auth";

export function LoginForm({ next = "" }: { next?: string }) {
  const [state, action] = useActionState(loginAction, null);
  if (state?.step === 2) return <ActivateForm initial={state} />;
  return (
    <form action={action} className="space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      <Field label="Утасны дугаар эсвэл нэвтрэх нэр" htmlFor="login">
        <Input id="login" name="login" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required inputMode="text" />
      </Field>
      <Field label="Нууц үг эсвэл түр нууц үг" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      {state?.error && <Alert variant="error">{state.error}</Alert>}
      <SubmitButton className="w-full" pendingText="Нэвтэрч байна…">
        Нэвтрэх
      </SubmitButton>
    </form>
  );
}
