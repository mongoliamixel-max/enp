import { notFound } from "next/navigation";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { appConfig } from "@/server/env";
import { deactivateAction, issueCodeAction, reactivateAction, setManagerAction, setRolesAction, setScopeAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Field, Input, Select } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";
import { EMPLOYMENT_LABELS, ROLE_LABELS } from "@/lib/constants";
import { CodePanel } from "../code-panel";

export const generateMetadata = adminTitle("Ажилтан");

const check = "h-5 w-5 accent-[#772C7C]";

export default async function AdminEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const me = await adminPage();
  const { id } = await params;
  const e = await prisma.employee.findUnique({
    where: { id },
    include: { department: true, manager: true, roles: { include: { role: true } }, managerScopes: true },
  });
  if (!e) notFound();
  const roles = e.roles.map((r) => r.role.code);
  const [departments, managers, sessions] = await Promise.all([
    prisma.department.findMany({ orderBy: { name: "asc" } }),
    prisma.employee.findMany({ where: { isActive: true, roles: { some: { role: { code: "MANAGER" } } }, NOT: { id: e.id } }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true } }),
    prisma.session.count({ where: { employeeId: e.id, expiresAt: { gt: new Date() } } }),
  ]);
  const scopeIds = new Set(e.managerScopes.map((s) => s.departmentId));

  return (
    <>
      <PageHeader title={e.fullName} back="/admin/employees" subtitle={[e.department?.name, e.position].filter(Boolean).join(" · ") || undefined} />

      <Card className="space-y-2 p-4 text-[15px]">
        <div className="flex flex-wrap gap-2">
          {!e.isActive ? <Badge variant="outline">Хаагдсан</Badge> : e.passwordHash ? <Badge variant="success">Идэвхтэй</Badge> : <Badge variant="warning">Идэвхжүүлээгүй</Badge>}
          <Badge variant={e.timelyEmployeeId ? "success" : "outline"}>{e.timelyEmployeeId ? "Timely-тэй холбогдсон" : "Timely-тэй холбогдоогүй"}</Badge>
          {e.dataSource === "MOCK" && <Badge variant="warning">Туршилтын өгөгдөл</Badge>}
        </div>
        <p>Ажлын байдал: {EMPLOYMENT_LABELS[e.employmentStatus] ?? e.employmentStatus}{e.timelyStatusLabel ? ` (Timely: ${e.timelyStatusLabel})` : ""}</p>
        <p>Нэвтрэх нэр: {e.loginName ?? e.email ?? "—"}</p>
        <p>Сүүлд идэвхтэй: {formatDateTime(e.lastActivityAt)} · Нээлттэй сесс: {sessions}</p>
        {e.timelyMissingCount > 0 && e.isActive && <Alert variant="warning">Сүүлийн {e.timelyMissingCount} бүрэн синкт Timely-д байгаагүй.</Alert>}
        {!e.isActive && (
          <p className="text-muted-foreground">
            Хаасан: {formatDateTime(e.deactivatedAt)} · {e.deactivationReason === "TIMELY_MISSING" ? "Timely-д идэвхтэй ажилтнаар байхгүй болсон" : e.deactivationReason}
          </p>
        )}
      </Card>

      {e.isActive && (
        <>
          <SectionTitle>{e.passwordHash ? "Нууц үг сэргээх" : "Бүртгэл идэвхжүүлэх"}</SectionTitle>
          <Card className="p-4">
            <CodePanel action={issueCodeAction.bind(null, e.id)} label={e.passwordHash ? "Сэргээх код үүсгэх" : "Идэвхжүүлэх код үүсгэх"} appUrl={appConfig().appUrl} />
          </Card>
        </>
      )}

      <SectionTitle>Эрх</SectionTitle>
      <Card className="p-4">
        <ActionForm action={setRolesAction.bind(null, e.id)} className="space-y-2">
          <label className="flex min-h-11 items-center gap-3 text-[15px] text-muted-foreground">
            <input type="checkbox" checked disabled className={check} /> {ROLE_LABELS.EMPLOYEE} (бүгдэд)
          </label>
          <label className="flex min-h-11 items-center gap-3 text-[15px]">
            <input type="checkbox" name="roles" value="MANAGER" defaultChecked={roles.includes("MANAGER")} className={check} /> {ROLE_LABELS.MANAGER} — даалгавар өгөх, хүсэлт шийдэх
          </label>
          <label className="flex min-h-11 items-center gap-3 text-[15px]">
            <input type="checkbox" name="roles" value="SYSTEM_ADMIN" defaultChecked={roles.includes("SYSTEM_ADMIN")} className={check} disabled={e.id === me.id} />
            {ROLE_LABELS.SYSTEM_ADMIN} — синк, эрх, тохиргоо
          </label>
          {e.id === me.id && <input type="hidden" name="roles" value="SYSTEM_ADMIN" />}
          <SubmitButton variant="outline" className="w-full">
            Эрх хадгалах
          </SubmitButton>
        </ActionForm>
      </Card>

      {roles.includes("MANAGER") && (
        <>
          <SectionTitle>Хариуцах хэлтэс</SectionTitle>
          <Card className="p-4">
            <p className="mb-2 text-sm text-muted-foreground">Менежер эдгээр хэлтсийн ажилтнууд болон шууд харьяа ажилтнууддаа даалгавар өгч, хүсэлт шийднэ.</p>
            <ActionForm action={setScopeAction.bind(null, e.id)} className="space-y-1">
              {departments.map((d) => (
                <label key={d.id} className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input type="checkbox" name="departments" value={d.id} defaultChecked={scopeIds.has(d.id)} className={check} /> {d.name}
                </label>
              ))}
              <SubmitButton variant="outline" className="mt-2 w-full">
                Хадгалах
              </SubmitButton>
            </ActionForm>
          </Card>
        </>
      )}

      <SectionTitle>Шууд удирдлага</SectionTitle>
      <Card className="p-4">
        <ActionForm action={setManagerAction.bind(null, e.id)} className="space-y-3">
          <Select name="managerId" defaultValue={e.managerId ?? ""} aria-label="Шууд удирдлага">
            <option value="">— Тохируулаагүй —</option>
            {managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
          <SubmitButton variant="outline" className="w-full">
            Хадгалах
          </SubmitButton>
        </ActionForm>
      </Card>

      <SectionTitle>Хандалт</SectionTitle>
      {e.isActive ? (
        e.id !== me.id && (
          <Sheet trigger="Хандалт хаах" triggerClassName="w-full text-destructive" title="Хандалтыг хаах уу?" description="Бүх төхөөрөмжөөс гаргаж, хүлээгдэж буй мэдэгдлийг цуцална. Ажлын түүх хадгалагдана.">
            <ActionForm action={deactivateAction.bind(null, e.id)} className="space-y-3">
              <Field label="Шалтгаан" htmlFor="reason">
                <Input id="reason" name="reason" maxLength={200} placeholder="Жишээ нь: Ажлаас гарсан" />
              </Field>
              <Select name="status" defaultValue="TERMINATED" aria-label="Төлөв">
                <option value="TERMINATED">Ажлаас гарсан</option>
                <option value="SUSPENDED">Түр хаах</option>
              </Select>
              <SubmitButton variant="destructive" className="w-full">
                Тийм, хаах
              </SubmitButton>
            </ActionForm>
          </Sheet>
        )
      ) : (
        <ActionForm action={reactivateAction.bind(null, e.id)}>
          <SubmitButton variant="outline" className="w-full">
            Хандалт сэргээх
          </SubmitButton>
        </ActionForm>
      )}
    </>
  );
}
