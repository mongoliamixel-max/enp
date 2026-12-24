"use client";
import { useState } from "react";
import type { ActionState } from "@/lib/action-state";
import { Sheet } from "@/components/ui/sheet";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%*?";

/** Strong temporary password from the browser's CSPRNG (never sent anywhere but the reset form). */
function generate(length = 14): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let s = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  if (!/\d/.test(s)) s = s.slice(0, -1) + "7";
  return s;
}

export function PasswordResetSheet({
  action,
  name,
  account,
  blocked,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  name: string;
  account: string;
  /** Reason the current admin may not reset this account (button stays, form explains). */
  blocked: string | null;
}) {
  const [show, setShow] = useState(false);
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && pw !== confirm;
  return (
    <Sheet trigger="Нууц үг солих" triggerSize="sm" triggerVariant="outline" title="Нууц үг солих" description={`${name} · ${account}`}>
      {blocked ? (
        <p className="rounded-[var(--radius-md)] bg-warning-soft px-4 py-3 text-[15px] text-warning">{blocked}</p>
      ) : (
        <ActionForm action={action} className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[15px]">
            <dt className="text-muted-foreground">Ажилтан</dt>
            <dd className="font-semibold">{name}</dd>
            <dt className="text-muted-foreground">Нэвтрэх нэр</dt>
            <dd className="font-mono">{account}</dd>
          </dl>
          <Field label="Шинэ нууц үг" htmlFor="rp-password" hint="Дор хаяж 8 тэмдэгт, зөвхөн тоо биш. Түр нууц үг үүсгэвэл илүү найдвартай.">
            <div className="flex gap-2">
              <Input id="rp-password" name="password" type={show ? "text" : "password"} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} maxLength={72} required />
              <Button variant="outline" onClick={() => setShow((v) => !v)} aria-pressed={show}>{show ? "Нуух" : "Харах"}</Button>
            </div>
          </Field>
          <Field label="Шинэ нууц үг давтах" htmlFor="rp-confirm">
            <Input id="rp-confirm" name="confirm" type={show ? "text" : "password"} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} minLength={8} maxLength={72} required />
          </Field>
          {mismatch && <p className="text-sm text-destructive">Нууц үг таарахгүй байна.</p>}
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => {
              const g = generate();
              setPw(g);
              setConfirm(g);
              setShow(true);
            }}
          >
            Хүчтэй түр нууц үг үүсгэх
          </Button>
          <Switch name="mustChange" defaultChecked label="Дараа нэвтрэхдээ нууц үгээ заавал солих" description="Ажилтан нэвтэрмэгц өөрийн нууц үгийг сонгох хүртэл бусад хуудас нээгдэхгүй." />
          <Field label="Таны (админы) өөрийн нууц үг" htmlFor="rp-actor" hint="Аюулгүй байдлын үүднээс таныг дахин баталгаажуулна.">
            <Input id="rp-actor" name="actorPassword" type="password" autoComplete="current-password" required />
          </Field>
          <p className="text-sm text-muted-foreground">Хадгалсны дараа ажилтан бүх төхөөрөмжөөс гарна. Шинэ нууц үгийг ажилтанд биечлэн эсвэл найдвартай сувгаар өгнө — мэдэгдэл, Timely-ээр хэзээ ч илгээхгүй.</p>
          <SubmitButton className="w-full" pendingText="Хадгалж байна…" disabled={mismatch || pw.length < 8}>Нууц үг солих</SubmitButton>
        </ActionForm>
      )}
    </Sheet>
  );
}
