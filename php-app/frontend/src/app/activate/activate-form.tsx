"use client";
import { useActionState } from "react";
import { activationAction, type ActivationState } from "@/app/actions/auth";
import { SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/alert";

export function ActivateForm({ initial = null }: { initial?: ActivationState }) {
  const [state, action] = useActionState<ActivationState, FormData>(activationAction, initial);
  if (state?.step === 2) {
    return (
      <form action={action} className="space-y-4">
        <p className="text-[17px]">
          Сайн байна уу, <b>{state.firstName}</b>!
        </p>
        <p className="text-[15px] text-muted-foreground">{state.phoneLogin || state.reset ? "Шинэ нууц үгээ үүсгэнэ үү." : "Нэвтрэх нэр болон нууц үгээ үүсгэнэ үү."}</p>
        <input type="hidden" name="step" value="2" />
        <input type="hidden" name="code" value={state.code} />
        <Field label="Нэвтрэх нэр" htmlFor="loginName" hint={state.phoneLogin ? "Timely-д бүртгэлтэй дугаар" : "Утасны дугаараа ашиглаж болно. Латин үсэг, тоо."}>
          <Input id="loginName" name="loginName" readOnly={state.phoneLogin} defaultValue={state.suggestedLogin} autoComplete="username" autoCapitalize="none" spellCheck={false} required />
        </Field>
        <Field label="Нууц үг" htmlFor="password" hint="Дор хаяж 8 тэмдэгт. Зөвхөн тоо байж болохгүй.">
          <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        </Field>
        <Field label="Нууц үг давтах" htmlFor="confirm">
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
        </Field>
        {state.error && <Alert variant="error">{state.error}</Alert>}
        <SubmitButton className="w-full" pendingText="Хадгалж байна…">
          Хадгалаад нэвтрэх
        </SubmitButton>
      </form>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <Field label="Идэвхжүүлэх код" htmlFor="code" hint="Жишээ нь: ABCD-2345">
        <Input
          id="code"
          name="code"
          required
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={12}
          className="text-center text-xl font-semibold tracking-[0.2em] uppercase"
        />
      </Field>
      {state?.error && <Alert variant="error">{state.error}</Alert>}
      <SubmitButton className="w-full" pendingText="Шалгаж байна…">
        Үргэлжлүүлэх
      </SubmitButton>
    </form>
  );
}
