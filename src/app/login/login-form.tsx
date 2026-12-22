"use client";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { loginAction } from "@/app/actions/auth";

export function LoginForm() {
  return (
    <ActionForm action={loginAction} className="space-y-4">
      <Field label="Утасны дугаар эсвэл нэвтрэх нэр" htmlFor="login">
        <Input id="login" name="login" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required inputMode="text" />
      </Field>
      <Field label="Нууц үг" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      <SubmitButton className="w-full" pendingText="Нэвтэрч байна…">
        Нэвтрэх
      </SubmitButton>
    </ActionForm>
  );
}
