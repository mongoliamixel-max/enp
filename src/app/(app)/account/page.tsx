import Link from "next/link";
import { requireUser } from "@/server/auth";
import { prisma } from "@/server/db";
import { isAdmin } from "@/server/access";
import { changePasswordAction, logoutAction } from "@/app/actions/auth";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Field, Input } from "@/components/ui/input";
import { ROLE_LABELS } from "@/lib/constants";
import { PwaSetup } from "@/components/pwa/pwa-setup";
import { pushConfig } from "@/server/push/webpush";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Бүртгэл" };

export default async function AccountPage() {
  const user = await requireUser();
  const me = await prisma.employee.findUniqueOrThrow({ where: { id: user.id }, include: { department: true, manager: true } });
  const roles = user.roles.filter((r) => r !== "EMPLOYEE");
  const push = pushConfig();
  const devices = await prisma.pushSubscription.findMany({
    where: { employeeId: user.id, OR: [{ isActive: true }, { revokedAt: { gt: new Date(Date.now() - 30 * 86400_000) } }] },
    orderBy: [{ isActive: "desc" }, { lastSeenAt: "desc" }],
    take: 20,
    select: { id: true, deviceLabel: true, createdAt: true, lastSuccessAt: true, isActive: true },
  });
  return (
    <>
      <PageHeader title="Бүртгэл" />
      <Card className="p-4">
        <p className="text-lg font-bold">{me.fullName}</p>
        {me.position && <p className="text-muted-foreground">{me.position}</p>}
        <dl className="mt-3 space-y-2 text-[15px]">
          {me.department && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Хэлтэс</dt>
              <dd className="text-right font-medium">{me.department.name}</dd>
            </div>
          )}
          {me.manager && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Шууд удирдлага</dt>
              <dd className="text-right font-medium">{me.manager.fullName}</dd>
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

      {isAdmin(user) && (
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
        userId={user.id}
        devices={devices.map((d) => ({ id: d.id, label: d.deviceLabel ?? "Төхөөрөмж", createdAt: formatDateTime(d.createdAt), lastSuccessAt: d.lastSuccessAt ? formatDateTime(d.lastSuccessAt) : null, active: d.isActive }))}
      />
      <p className="mt-4 text-center text-sm text-muted-foreground">Мэдэгдлүүд «Мэдэгдэл» хэсэгт хадгалагдана. Админы тохиргооноос хамаарч Timely апп-аар ч ирж болно.</p>
    </>
  );
}
