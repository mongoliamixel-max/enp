import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { syncAllowed } from "@/server/timely/sync";
import { syncEmployeesAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination, pageOf } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { LinkButton } from "@/components/ui/button";
import { accessStatus, employmentStatus } from "@/lib/employee-status";
import { formatDateTime } from "@/lib/format";

export const generateMetadata = adminTitle("Ажилтнууд");

const PAGE_SIZE = 25;
type SP = { q?: string; dept?: string; pos?: string; status?: string; access?: string; page?: string };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await adminPage();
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

  const [total, departments, positions, settings, lastRun] = await Promise.all([
    prisma.employee.count({ where }),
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
      notificationsEnabled: true,
      assignable: true,
      isTestParticipant: true,
      dataSource: true,
      department: { select: { name: true } },
      manager: { select: { fullName: true } },
      roles: { select: { role: { select: { code: true } } } },
    },
    orderBy: [{ isActive: "desc" }, { fullName: "asc" }],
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
    employment: employmentStatus({ employmentStatus: e.employmentStatus, timelyStatusLabel: e.timelyStatusLabel, hasTimely: Boolean(e.timelyEmployeeId) }),
    roles: e.roles.map((r) => r.role.code),
    test: e.isTestParticipant || e.dataSource === "MOCK" || e.dataSource === "TEST",
  }));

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
                Ажилтны мэдээлэл шинэчлэх
              </SubmitButton>
            </ActionForm>
          </div>
        }
      />
      {!allowed.ok && <Alert variant="warning" className="mb-4">{allowed.message}</Alert>}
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
            label: "Апп хандалт",
            value: sp.access ?? "",
            options: [
              { value: "", label: "Бүгд" },
              { value: "ACTIVE", label: "Идэвхтэй" },
              { value: "PENDING", label: "Идэвхжүүлэх хүлээгдэж буй" },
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
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH>Нэр</TH>
                  <TH>Хэлтэс</TH>
                  <TH>Албан тушаал</TH>
                  <TH>Ажлын төлөв</TH>
                  <TH>Апп хандалт</TH>
                  <TH>Хариуцсан удирдлага</TH>
                  <TH>Мэдэгдэл</TH>
                </TR>
              </THead>
              <TBody>
                {view.map((e) => (
                  <TR key={e.id} className="hover:bg-muted/50">
                    <TD>
                      <Link href={`/management/employees/${e.id}`} className="font-semibold text-foreground hover:text-primary hover:underline">
                        {e.fullName}
                      </Link>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {e.roles.includes("SYSTEM_ADMIN") && <Badge variant="primary">Админ</Badge>}
                        {e.roles.includes("MANAGER") && <Badge variant="primary">Менежер</Badge>}
                        {e.test && <Badge variant="outline">Туршилтын бүртгэл</Badge>}
                      </span>
                    </TD>
                    <TD>{e.department?.name ?? "—"}</TD>
                    <TD>{e.position ?? "—"}</TD>
                    <TD>
                      <Badge variant={e.employment.variant}>{e.employment.label}</Badge>
                    </TD>
                    <TD>
                      <Badge variant={e.access.variant}>{e.access.label}</Badge>
                    </TD>
                    <TD>{e.manager?.fullName ?? "—"}</TD>
                    <TD>{e.notificationsEnabled ? <Badge variant="success">Хүлээн авна</Badge> : <Badge variant="outline">Хаасан</Badge>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <div className="space-y-3 md:hidden">
            {view.map((e) => (
              <Link key={e.id} href={`/management/employees/${e.id}`} className="block">
                <Card className="p-4">
                  <p className="font-semibold">{e.fullName}</p>
                  <p className="text-[15px] text-muted-foreground">{[e.department?.name, e.position].filter(Boolean).join(" · ") || "—"}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge variant={e.employment.variant}>{e.employment.label}</Badge>
                    <Badge variant={e.access.variant}>{e.access.label}</Badge>
                    {e.roles.includes("SYSTEM_ADMIN") && <Badge variant="primary">Админ</Badge>}
                    {e.roles.includes("MANAGER") && <Badge variant="primary">Менежер</Badge>}
                    {e.test && <Badge variant="outline">Туршилтын бүртгэл</Badge>}
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </>
      )}
      <Pagination page={page} pages={pages} total={total} base={base} />
    </>
  );
}
