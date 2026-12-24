import { notFound } from "next/navigation";
import Link from "next/link";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { appConfig } from "@/server/env";
import { pickerPeople } from "@/server/directory";
import { deactivateAction, issueCodeAction, reactivateAction, setFlagsAction, setManagerAction, setRolesAction, setScopeAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Field, Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { EmployeePicker } from "@/components/employee-picker";
import { accessStatus, employmentStatus } from "@/lib/employee-status";
import { formatDateTime } from "@/lib/format";
import { ROLE_LABELS, STATUS_LABELS, isAssigneeStatus } from "@/lib/constants";
import { CodePanel } from "../code-panel";
import { PasswordResetSheet } from "../password-reset-sheet";
import { adminResetRightAction, resetPasswordAction } from "@/app/actions/password";
import { resetPermission } from "@/server/password-admin";

export const generateMetadata = adminTitle("Ажилтан");

const check = "h-5 w-5 accent-[#772C7C]";

export default async function EmployeeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await adminPage();
  const { id } = await params;
  const e = await prisma.employee.findUnique({
    where: { id },
    include: { department: true, manager: { select: { id: true, fullName: true } }, roles: { include: { role: true } }, managerScopes: true },
  });
  if (!e) notFound();
  const roles = e.roles.map((r) => r.role.code);
  const meFlags = await prisma.employee.findUnique({ where: { id: me.id }, select: { canResetAdminPasswords: true } });
  const canGrant = Boolean(meFlags?.canResetAdminPasswords);
  const perm = resetPermission({ id: me.id, roles: me.roles, canResetAdminPasswords: canGrant }, { id: e.id, roles });
  const resetBlocked =
    perm === "self" ? "Өөрийн нууц үгийг «Бүртгэл» хэсгээс солино уу."
    : perm === "admin-target" ? "Өөр админы нууц үг солихын тулд «Админы нууц үг солих» тусгай эрх шаардлагатай."
    : !e.isActive ? "Хандалт хаагдсан ажилтны нууц үгийг солих боломжгүй."
    : !e.passwordHash || (!e.loginName && !e.email) ? "Ажилтан бүртгэлээ идэвхжүүлээгүй. Доорх идэвхжүүлэх кодыг ашиглана уу."
    : null;
  const [departments, managers, sessions, history] = await Promise.all([
    prisma.department.findMany({ orderBy: { name: "asc" } }),
    pickerPeople(me, "manager"),
    prisma.session.count({ where: { employeeId: e.id, expiresAt: { gt: new Date() } } }),
    prisma.taskAssignee.findMany({
      where: { employeeId: e.id },
      include: { task: { select: { id: true, title: true, status: true, creator: { select: { fullName: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);
  const scopeIds = new Set(e.managerScopes.map((s) => s.departmentId));
  const access = accessStatus(e);
  const employment = employmentStatus(e);
  const managerOptions = managers.filter((m) => m.id !== e.id);
  if (e.manager && !managerOptions.some((m) => m.id === e.manager!.id)) managerOptions.unshift({ id: e.manager.id, name: e.manager.fullName, department: null, departmentId: null, position: null });

  return (
    <>
      <PageHeader title={e.fullName} back="/management/employees" subtitle={[e.department?.name, e.position].filter(Boolean).join(" · ") || undefined} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card className="space-y-3 p-4 text-[15px]">
            <div className="flex flex-wrap gap-2">
              <Badge variant={employment.variant}>{employment.label}</Badge>
              <Badge variant={access.variant}>Апп: {access.label}</Badge>
              {(e.isTestParticipant || e.dataSource === "MOCK" || e.dataSource === "TEST") && <Badge variant="outline">Туршилтын бүртгэл</Badge>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-muted-foreground">Эх сурвалж</dt>
              <dd>{e.timelyEmployeeId ? "Timely" : e.dataSource === "MANUAL" ? "Гараар нэмсэн" : "Туршилт"}</dd>
              <dt className="text-muted-foreground">Нэвтрэх нэр</dt>
              <dd>{e.loginName ?? (e.dataSource === "TIMELY" ? e.phone : null) ?? e.email ?? "—"}</dd>
              <dt className="text-muted-foreground">Сүүлд идэвхтэй</dt>
              <dd>{formatDateTime(e.lastActivityAt)}</dd>
              <dt className="text-muted-foreground">Нээлттэй сесс</dt>
              <dd>{sessions}</dd>
              <dt className="text-muted-foreground">Timely-с шинэчилсэн</dt>
              <dd>{formatDateTime(e.timelySyncedAt)}</dd>
            </dl>
            {e.timelyMissingCount > 0 && e.isActive && <Alert variant="warning">Сүүлийн {e.timelyMissingCount} бүрэн шинэчлэлтэд Timely-д байгаагүй.</Alert>}
            {!e.isActive && (
              <p className="text-muted-foreground">
                Хаасан: {formatDateTime(e.deactivatedAt)} ·{" "}
                {e.deactivationReason === "TIMELY_MISSING" ? "Timely-д идэвхтэй ажилтнаар байхгүй болсон" : e.deactivationReason === "TEST_ACCOUNT_CLEANUP" ? "Туршилтын бүртгэл цэвэрлэсэн" : e.deactivationReason}
              </p>
            )}
          </Card>

          <section>
            <SectionTitle>Тохиргоо</SectionTitle>
            <Card className="p-4">
              <ActionForm action={setFlagsAction.bind(null, e.id)} className="space-y-3">
                <Switch name="assignable" defaultChecked={e.assignable} label="Ажил оноож болно" description="Унтраавал ажил өгөх жагсаалтад харагдахгүй." />
                <Switch name="notificationsEnabled" defaultChecked={e.notificationsEnabled} label="Мэдэгдэл хүлээн авна" description="Унтраавал Timely мэдэгдэл, сануулга илгээхгүй." />
                <SubmitButton variant="outline" className="w-full">
                  Хадгалах
                </SubmitButton>
              </ActionForm>
            </Card>
          </section>

          <section>
            <SectionTitle>Хариуцсан удирдлага</SectionTitle>
            <Card className="p-4">
              <ActionForm action={setManagerAction.bind(null, e.id)} className="space-y-3">
                <EmployeePicker name="managerId" label="Шууд удирдлага" multiple={false} people={managerOptions} defaultSelected={e.managerId ? [e.managerId] : []} placeholder="Тохируулаагүй" emptyText="Менежер эрхтэй ажилтан алга." hint="Хүсэлт шийдвэрлэх, ажил хянах удирдлага. Хоосон үлдээж болно." />
                <SubmitButton variant="outline" className="w-full">
                  Хадгалах
                </SubmitButton>
              </ActionForm>
            </Card>
          </section>

          {e.isActive && e.passwordHash && (
            <section>
              <SectionTitle>Нууц үг солих (админ)</SectionTitle>
              <Card className="space-y-3 p-4">
                <p className="text-[15px] text-muted-foreground">Ажилтны шинэ нууц үгийг шууд тохируулна. Ажилтан бүх төхөөрөмжөөс гарна.</p>
                <PasswordResetSheet action={resetPasswordAction.bind(null, e.id)} name={e.fullName} account={e.loginName ?? e.email ?? "—"} blocked={resetBlocked} />
                {roles.includes("SYSTEM_ADMIN") && (
                  <div className="border-t border-border pt-3 text-[15px]">
                    <p>
                      «Админы нууц үг солих» тусгай эрх: <b>{e.canResetAdminPasswords ? "Байгаа" : "Байхгүй"}</b>
                    </p>
                    {canGrant ? (
                      <ActionForm action={adminResetRightAction.bind(null, e.id, !e.canResetAdminPasswords)} className="mt-2">
                        <SubmitButton size="sm" variant="outline">{e.canResetAdminPasswords ? "Эрхийг хасах" : "Эрх олгох"}</SubmitButton>
                      </ActionForm>
                    ) : (
                      <p className="mt-1 text-sm text-muted-foreground">Энэ эрхийг зөвхөн уг эрхтэй админ олгоно.</p>
                    )}
                  </div>
                )}
              </Card>
            </section>
          )}

          {e.isActive && (
            <section>
              <SectionTitle>{e.passwordHash ? "Нууц үг сэргээх код" : "Бүртгэл идэвхжүүлэх"}</SectionTitle>
              <Card className="p-4">
                <CodePanel action={issueCodeAction.bind(null, e.id)} label={e.dataSource === "TIMELY" ? "Түр нууц үг үүсгэх" : e.passwordHash ? "Сэргээх код үүсгэх" : "Идэвхжүүлэх код үүсгэх"} appUrl={appConfig().appUrl} kind={e.dataSource === "TIMELY" ? "timely" : e.passwordHash ? "reset" : "activate"} login={e.dataSource === "TIMELY" ? e.phone : e.loginName} />
              </Card>
            </section>
          )}
        </div>

        <div className="space-y-4">
          <section>
            <SectionTitle>Эрх</SectionTitle>
            <Card className="p-4">
              <ActionForm action={setRolesAction.bind(null, e.id)} className="space-y-1">
                <label className="flex min-h-11 items-center gap-3 text-[15px] text-muted-foreground">
                  <input type="checkbox" checked disabled className={check} /> {ROLE_LABELS.EMPLOYEE} (бүгдэд)
                </label>
                <label className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input type="checkbox" name="roles" value="MANAGER" defaultChecked={roles.includes("MANAGER")} className={check} /> {ROLE_LABELS.MANAGER} — ажил өгөх, хүсэлт шийдэх
                </label>
                <label className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input type="checkbox" name="roles" value="SYSTEM_ADMIN" defaultChecked={roles.includes("SYSTEM_ADMIN")} className={check} disabled={e.id === me.id} />
                  {ROLE_LABELS.SYSTEM_ADMIN} — удирдлагын хэсэг
                </label>
                {e.id === me.id && <input type="hidden" name="roles" value="SYSTEM_ADMIN" />}
                <SubmitButton variant="outline" className="mt-2 w-full">
                  Эрх хадгалах
                </SubmitButton>
              </ActionForm>
            </Card>
          </section>

          {roles.includes("MANAGER") && (
            <section>
              <SectionTitle>Хариуцах хэлтэс (хандах эрх)</SectionTitle>
              <Card className="p-4">
                <p className="mb-2 text-sm text-muted-foreground">Менежер эдгээр хэлтсийн ажилтнууд болон шууд харьяа ажилтнууддаа ажил өгч, хүсэлт шийднэ.</p>
                <ActionForm action={setScopeAction.bind(null, e.id)}>
                  <div className="max-h-72 space-y-1 overflow-y-auto">
                    {departments.map((d) => (
                      <label key={d.id} className="flex min-h-11 items-center gap-3 text-[15px]">
                        <input type="checkbox" name="departments" value={d.id} defaultChecked={scopeIds.has(d.id)} className={check} /> {d.name}
                      </label>
                    ))}
                  </div>
                  <SubmitButton variant="outline" className="mt-2 w-full">
                    Хадгалах
                  </SubmitButton>
                </ActionForm>
              </Card>
            </section>
          )}

          <section>
            <SectionTitle>Апп хандалт</SectionTitle>
            <Card className="p-4">
              {e.isActive ? (
                e.id !== me.id ? (
                  <Sheet trigger="Хандалт хаах" triggerClassName="w-full text-destructive" title="Хандалтыг хаах уу?" description="Бүх төхөөрөмжөөс гаргаж, хүлээгдэж буй мэдэгдлийг цуцална. Ажлын түүх хадгалагдана.">
                    <ActionForm action={deactivateAction.bind(null, e.id)} className="space-y-3">
                      <Field label="Шалтгаан" htmlFor="reason">
                        <Input id="reason" name="reason" maxLength={200} placeholder="Жишээ нь: Ажлаас гарсан" />
                      </Field>
                      <Select name="status" defaultValue="SUSPENDED" aria-label="Төрөл">
                        <option value="SUSPENDED">Түр хаах (Timely шинэчлэлт сэргээхгүй)</option>
                        <option value="TERMINATED">Ажлаас гарсан</option>
                      </Select>
                      <SubmitButton variant="destructive" className="w-full">
                        Тийм, хаах
                      </SubmitButton>
                    </ActionForm>
                  </Sheet>
                ) : (
                  <p className="text-[15px] text-muted-foreground">Өөрийнхөө хандалтыг хаах боломжгүй.</p>
                )
              ) : (
                <ActionForm action={reactivateAction.bind(null, e.id)}>
                  <SubmitButton variant="outline" className="w-full">
                    Хандалт сэргээх
                  </SubmitButton>
                </ActionForm>
              )}
            </Card>
          </section>

          <section>
            <SectionTitle count={history.length || undefined}>Ажлын түүх</SectionTitle>
            {history.length ? (
              <Card className="divide-y divide-border">
                {history.map((a) => (
                  <div key={a.id} className="px-4 py-3 text-[15px]">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 font-semibold">{a.task.title}</span>
                      <Badge variant={a.status === "DONE" ? "success" : a.status === "CANCELLED" ? "outline" : "primary"}>{isAssigneeStatus(a.status) ? STATUS_LABELS[a.status] : a.status}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {formatDateTime(a.createdAt)} · Өгсөн: {a.task.creator.fullName}
                      {a.task.status === "CANCELLED" ? " · Даалгавар цуцлагдсан" : ""}
                    </p>
                  </div>
                ))}
              </Card>
            ) : (
              <p className="text-[15px] text-muted-foreground">Оноосон ажил алга.</p>
            )}
            <Link href="/management/tasks" className="mt-2 inline-block text-[15px] font-semibold text-primary">
              Бүх ажил →
            </Link>
          </section>
        </div>
      </div>
    </>
  );
}
