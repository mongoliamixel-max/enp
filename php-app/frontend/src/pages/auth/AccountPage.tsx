// src/app/(app)/account/page.tsx
import Link from "next/link";
import { changePasswordAction, logoutAction } from "@/app/actions/auth";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Field, Input } from "@/components/ui/input";
import { ROLE_LABELS, type RoleCode } from "@/lib/constants";
import { PwaSetup } from "@/components/pwa/pwa-setup";
import { formatDateTime } from "@/lib/format";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

type Data = {
  me: { fullName: string; position: string | null; loginName: string | null; email: string | null; department: string | null; manager: string | null };
  roles: RoleCode[];
  isAdmin: boolean;
  push: { enabled: boolean; configured: boolean; publicKey: string };
  userId: string;
  devices: { id: string; label: string; createdAt: Date; lastSuccessAt: Date | null; active: boolean }[];
};

export default function AccountPage() {
  useTitle("Бүртгэл");
  const state = useApi<Data>("/api/account");
  return (
    <Page state={state}>
      {({ me, roles, isAdmin, push, userId, devices }) => (
        <>
          <PageHeader title="Бүртгэл" />
          <Card className="p-4">
            <p className="text-lg font-bold">{me.fullName}</p>
            {me.position && <p className="text-muted-foreground">{me.position}</p>}
            <dl className="mt-3 space-y-2 text-[15px]">
              {me.department && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Хэлтэс</dt>
                  <dd className="text-right font-medium">{me.department}</dd>
                </div>
              )}
              {me.manager && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Шууд удирдлага</dt>
                  <dd className="text-right font-medium">{me.manager}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Нэвтрэх нэр</dt>
                <dd className="text-right font-medium">{me.loginName ?? me.email ?? "—"}</dd>
              </div>
              {roles.length > 0 && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Эрх</dt>
                  <dd className="text-right font-medium">{roles.map((r) => ROLE_LABELS[r]).join(", ")}</dd>
                </div>
              )}
            </dl>
          </Card>

          {isAdmin && (
            <Link href="/management" className="mt-4 flex min-h-14 items-center justify-between rounded-[var(--radius-lg)] border border-border bg-white px-4 font-semibold">
              Системийн удирдлага
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="m9 18 6-6-6-6" />
              </svg>
            </Link>
          )}

          <div className="mt-4 space-y-2">
            <Sheet trigger="Нууц үг солих" triggerClassName="w-full" title="Нууц үг солих">
              <ActionForm action={changePasswordAction} className="space-y-4">
                <Field label="Одоогийн нууц үг" htmlFor="current">
                  <Input id="current" name="current" type="password" autoComplete="current-password" required />
                </Field>
                <Field label="Шинэ нууц үг" htmlFor="password" hint="Дор хаяж 8 тэмдэгт.">
                  <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
                </Field>
                <Field label="Шинэ нууц үг давтах" htmlFor="confirm">
                  <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
                </Field>
                <SubmitButton className="w-full">Хадгалах</SubmitButton>
              </ActionForm>
            </Sheet>
            <form action={logoutAction}>
              <Button type="submit" variant="outline" className="w-full text-destructive">
                Гарах
              </Button>
            </form>
          </div>

          <PwaSetup
            publicKey={push.publicKey}
            enabled={push.enabled}
            configured={push.configured}
            userId={userId}
            devices={devices.map((d) => ({ id: d.id, label: d.label, createdAt: formatDateTime(d.createdAt), lastSuccessAt: d.lastSuccessAt ? formatDateTime(d.lastSuccessAt) : null, active: d.active }))}
          />
          <p className="mt-4 text-center text-sm text-muted-foreground">Мэдэгдлүүд «Мэдэгдэл» хэсэгт хадгалагдана. Админы тохиргооноос хамаарч Timely апп-аар ч ирж болно.</p>
        </>
      )}
    </Page>
  );
}
