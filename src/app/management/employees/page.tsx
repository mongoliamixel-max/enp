import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { syncAllowed } from "@/server/timely/sync";
import { previewSyncAction, syncEmployeesAction } from "@/app/actions/admin";
import { SyncPreviewPanel } from "./sync-preview-panel";
import { PasswordResetSheet } from "./password-reset-sheet";
import { resetPasswordAction } from "@/app/actions/password";
import { resetPermission } from "@/server/password-admin";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination, pageOf } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { LinkButton } from "@/components/ui/button";
import { accessStatus, roleOf, timelyState } from "@/lib/employee-status";
import { formatDateTime } from "@/lib/format";

export const generateMetadata = adminTitle("Ажилтнууд");

const PAGE_SIZE = 25;
type SP = { q?: string; dept?: string; pos?: string; status?: string; access?: string; page?: string };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await adminPage();
  const meFlags = await prisma.employee.findUnique({ where: { id: me.id }, select: { canResetAdminPasswords: true } });
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 60);
  const where: Prisma.EmployeeWhereInput = {};
  const and: Prisma.EmployeeWhereInput[] = [];
  if (q) and.push({ OR: [{ fullName: { contains: q } }, { firstName: { contains: q } }, { lastName: { contains: q } }] });
  if (sp.dept) and.push({ departmentId: sp.dept });
  if (sp.pos) and.push({ position: sp.pos });
  if (sp.status === "active") and.push({ employmentStatus: "ACTIVE" });
  if (sp.status === "inactive") and.push({ employmentStatus: { not: "ACTIVE" } });
  if (sp.access === "ACTIVE") and.push({ isActive: true, passwordHash: { not: null } });
  if (sp.access === "PENDING") and.push({ isActive: true, passwordHash: null });
  if (sp.access === "SUSPENDED") and.push({ isActive: false, accessSuspended: true });
  if (sp.access === "DISABLED") and.push({ isActive: false, accessSuspended: false });
  if (and.length) where.AND = and;

  const [total, linked, pending, departments, positions, settings, lastRun] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.count({ where: { AND: [where, { timelyEmployeeId: { not: null }, isTestParticipant: false, dataSource: { notIn: ["MOCK", "TEST"] } }] } }),
    prisma.employee.count({ where: { AND: [where, { isActive: true, passwordHash: null }] } }),
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.employee.findMany({ where: { position: { not: null } }, distinct: ["position"], select: { position: true }, orderBy: { position: "asc" }, take: 200 }),
    getSettings(),
    prisma.syncRun.findFirst({ where: { kind: "EMPLOYEES" }, orderBy: { startedAt: "desc" } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = pageOf(sp.page, pages);
  const rows = await prisma.employee.findMany({
    where,
    select: {
      id: true,
      fullName: true,
      position: true,
      employmentStatus: true,
      timelyStatusLabel: true,
      timelyEmployeeId: true,
      isActive: true,
      accessSuspended: true,
      passwordHash: true,
      loginName: true,
      email: true,
      notificationsEnabled: true,
      assignable: true,
      isTestParticipant: true,
      dataSource: true,
      department: { select: { name: true } },
      roles: { select: { role: { select: { code: true } } } },
    },
    orderBy: [{ isActive: "desc" }, { fullName: "asc" }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  const qs = new URLSearchParams(Object.entries({ q, dept: sp.dept ?? "", pos: sp.pos ?? "", status: sp.status ?? "", access: sp.access ?? "" }).filter(([, v]) => v)).toString();
  const base = `/management/employees${qs ? `?${qs}` : ""}`;
  const activeFilters = [q, sp.dept, sp.pos, sp.status, sp.access].filter(Boolean).length;
  const allowed = syncAllowed();

  const view = rows.map((e) => ({
    ...e,
    access: accessStatus({ isActive: e.isActive, accessSuspended: e.accessSuspended, hasPassword: Boolean(e.passwordHash) }),
    timely: timelyState({
      employmentStatus: e.employmentStatus,
      timelyStatusLabel: e.timelyStatusLabel,
      hasTimely: Boolean(e.timelyEmployeeId),
      test: e.isTestParticipant || e.dataSource === "MOCK" || e.dataSource === "TEST",
    }),
    role: roleOf(e.roles.map((r) => r.role.code)),
    reset: resetBlock(e),
  }));

  // Why the signed-in admin may not reset this account (null = allowed). The server re-checks everything.
  function resetBlock(e: { id: string; isActive: boolean; passwordHash: string | null; loginName: string | null; email: string | null; roles: { role: { code: string } }[] }): string | null {
    const p = resetPermission({ id: me.id, roles: me.roles, canResetAdminPasswords: Boolean(meFlags?.canResetAdminPasswords) }, { id: e.id, roles: e.roles.map((r) => r.role.code) });
    if (p === "self") return "Өөрийн нууц үгийг «Бүртгэл» хэсгээс солино уу.";
    if (p === "admin-target") return "Өөр админы нууц үг солихын тулд «Админы нууц үг солих» тусгай эрх шаардлагатай. Уг эрхтэй админд хандана уу.";
    if (p !== "ok") return "Нууц үг солих эрх танд алга.";
    if (!e.isActive) return "Хандалт хаагдсан ажилтны нууц үгийг солих боломжгүй.";
    if (!e.passwordHash || (!e.loginName && !e.email)) return "Ажилтан бүртгэлээ идэвхжүүлээгүй. Дэлгэрэнгүй хуудаснаас идэвхжүүлэх код үүсгэнэ үү.";
    return null;
  }

  return (
    <>
      <PageHeader
        title="Ажилтнууд"
        subtitle={`Сүүлд амжилттай шинэчилсэн: ${settings["timely.lastSyncAt"] ? formatDateTime(settings["timely.lastSyncAt"]) : "—"}`}
        action={
          <div className="flex flex-wrap justify-end gap-2">
            <LinkButton href="/management/employees/new" variant="outline" size="sm">
              Гараар нэмэх
            </LinkButton>
            <ActionForm action={syncEmployeesAction} showSuccessInline>
              <SubmitButton size="sm" pendingText="Шинэчилж байна…">
                Timely-с шинэчлэх
              </SubmitButton>
            </ActionForm>
          </div>
        }
      />
      {!allowed.ok && <Alert variant="warning" className="mb-4">{allowed.message}</Alert>}
      <SyncPreviewPanel action={previewSyncAction} />
      {lastRun && lastRun.status !== "SUCCESS" && (
        <Alert variant="warning" className="mb-4">
          Сүүлийн оролдлого ({formatDateTime(lastRun.startedAt)}): {lastRun.message}
        </Alert>
      )}

      <FilterBar
        action="/management/employees"
        active={activeFilters}
        fields={[
          { type: "search", name: "q", label: "Нэр", value: q, placeholder: "Нэрээр хайх" },
          { type: "select", name: "dept", label: "Хэлтэс", value: sp.dept ?? "", options: [{ value: "", label: "Бүх хэлтэс" }, ...departments.map((d) => ({ value: d.id, label: d.name }))] },
          { type: "select", name: "pos", label: "Албан тушаал", value: sp.pos ?? "", options: [{ value: "", label: "Бүгд" }, ...positions.map((p) => ({ value: p.position!, label: p.position! }))] },
          { type: "select", name: "status", label: "Ажлын төлөв", value: sp.status ?? "", options: [{ value: "", label: "Бүгд" }, { value: "active", label: "Ажиллаж байгаа" }, { value: "inactive", label: "Ажиллахгүй" }] },
          {
            type: "select",
            name: "access",
            label: "Аппын хандалт",
            value: sp.access ?? "",
            options: [
              { value: "", label: "Бүгд" },
              { value: "ACTIVE", label: "Идэвхтэй" },
              { value: "PENDING", label: "Хүлээгдэж буй" },
              { value: "SUSPENDED", label: "Түр хаасан" },
              { value: "DISABLED", label: "Хаагдсан" },
            ],
          },
        ]}
      />

      {!view.length ? (
        <EmptyState title="Ажилтан олдсонгүй" text={activeFilters ? "Шүүлтүүрээ өөрчилнө үү." : "Timely-с ажилтны мэдээлэл шинэчлэх эсвэл гараар нэмнэ үү."} />
      ) : (
        <>
          <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
            <span>{activeFilters ? "Шүүлтэд таарсан" : "Нийт"} <strong>{total}</strong></span>
            <span>Timely-тэй холбогдсон <strong>{linked}</strong></span>
            <span>Идэвхжүүлэх хүлээлттэй <strong>{pending}</strong></span>
          </div>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH>Нэр</TH>
                  <TH>Хэлтэс</TH>
                  <TH>Албан тушаал</TH>
                  <TH>Эрх</TH>
                  <TH>Ажлын төлөв</TH>
                  <TH>Аппын хандалт</TH>
                  <TH className="text-right">Үйлдэл</TH>
                </TR>
              </THead>
              <TBody>
                {view.map((e) => (
                  <TR key={e.id} className="hover:bg-muted/50">
                    <TD>
                      <Link href={`/management/employees/${e.id}`} className="font-semibold text-foreground hover:text-primary hover:underline">
                        {e.fullName}
                      </Link>
                      {!e.notificationsEnabled && <span className="block text-[13px] text-muted-foreground">Мэдэгдэл хаасан</span>}
                    </TD>
                    <TD>{e.department?.name ?? "—"}</TD>
                    <TD>{e.position ?? "—"}</TD>
                    <TD>
                      <Badge variant={e.role.variant}>{e.role.label}</Badge>
                    </TD>
                    <TD>
                      <Badge variant={e.timely.variant} title={e.timely.label}>{e.timely.variant === "success" ? e.timelyStatusLabel || "Ажиллаж буй" : e.timely.label.replace("Туршилтын бүртгэл", "Туршилт").replace("Timely-тэй холбогдоогүй", "Холбоогүй")}</Badge>
                    </TD>
                    <TD>
                      <Badge variant={e.access.variant} title={e.access.label}>{e.access.key === "PENDING" ? "Хүлээгдэж буй" : e.access.label}</Badge>
                    </TD>
                    <TD className="text-right">
                      <PasswordResetSheet action={resetPasswordAction.bind(null, e.id)} name={e.fullName} account={e.loginName ?? e.email ?? "—"} blocked={e.reset} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <div className="space-y-2 md:hidden">
            {view.map((e) => (
              <div key={e.id} className="space-y-1">
              <Link href={`/management/employees/${e.id}`} className="block">
                <Card className="p-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 font-semibold">{e.fullName}</p>
                    <Badge variant={e.role.variant}>{e.role.label}</Badge>
                  </div>
                  <p className="text-[13px] text-muted-foreground">{[e.department?.name, e.position].filter(Boolean).join(" · ") || "—"}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge variant={e.timely.variant} title={e.timely.label}>{e.timely.variant === "success" ? e.timelyStatusLabel || "Ажиллаж буй" : e.timely.label.replace("Туршилтын бүртгэл", "Туршилт").replace("Timely-тэй холбогдоогүй", "Холбоогүй")}</Badge>
                    <Badge variant={e.access.variant} title={e.access.label}>{e.access.key === "PENDING" ? "Хүлээгдэж буй" : e.access.label}</Badge>
                  </div>
                </Card>
              </Link>
              <div className="flex justify-end">
                <PasswordResetSheet action={resetPasswordAction.bind(null, e.id)} name={e.fullName} account={e.loginName ?? e.email ?? "—"} blocked={e.reset} />
              </div>
              </div>
            ))}
          </div>
        </>
      )}
      <Pagination showTotal={false} page={page} pages={pages} total={total} base={base} />
    </>
  );
}
