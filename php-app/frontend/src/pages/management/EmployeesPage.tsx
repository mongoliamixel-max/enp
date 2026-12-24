// src/app/management/employees/page.tsx
import Link from "next/link";
import { useSearchParams } from "react-router";
import { previewSyncAction, syncEmployeesAction } from "@/app/actions/admin";
import { SyncPreviewPanel } from "@/app/management/employees/sync-preview-panel";
import { PasswordResetSheet } from "@/app/management/employees/password-reset-sheet";
import { resetPasswordAction } from "@/app/actions/password";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { LinkButton } from "@/components/ui/button";
import { accessStatus, roleOf, timelyState } from "@/lib/employee-status";
import { formatDateTime } from "@/lib/format";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

type Row = {
  id: string;
  fullName: string;
  position: string | null;
  employmentStatus: string;
  timelyStatusLabel: string | null;
  hasTimely: boolean;
  isActive: boolean;
  accessSuspended: boolean;
  hasPassword: boolean;
  loginName: string | null;
  email: string | null;
  notificationsEnabled: boolean;
  assignable: boolean;
  isTestParticipant: boolean;
  dataSource: string;
  department: { name: string } | null;
  roles: string[];
  reset: string | null;
};
type Data = {
  total: number;
  linked: number;
  pending: number;
  page: number;
  pages: number;
  rows: Row[];
  departments: { id: string; name: string }[];
  positions: string[];
  lastSyncAt: string | null;
  lastRun: { status: string; message: string | null; startedAt: string } | null;
  allowed: { ok: boolean; message?: string };
};

export default function EmployeesPage() {
  useTitle("Ажилтнууд");
  const [sp] = useSearchParams();
  const get = (k: string) => sp.get(k) ?? "";
  const q = get("q").trim().slice(0, 60);
  const filters = { q, dept: get("dept"), pos: get("pos"), status: get("status"), access: get("access") };
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const apiQs = new URLSearchParams(Object.entries({ ...filters, page: get("page") }).filter(([, v]) => v)).toString();
  const state = useApi<Data>(`/api/management/employees${apiQs ? `?${apiQs}` : ""}`, { revive: false });
  const base = `/management/employees${qs ? `?${qs}` : ""}`;
  const activeFilters = [q, filters.dept, filters.pos, filters.status, filters.access].filter(Boolean).length;

  return (
    <Page state={state}>
      {({ total, linked, pending, page, pages, rows, departments, positions, lastSyncAt, lastRun, allowed }) => {
        const view = rows.map((e) => ({
          ...e,
          access: accessStatus({ isActive: e.isActive, accessSuspended: e.accessSuspended, hasPassword: e.hasPassword }),
          timely: timelyState({
            employmentStatus: e.employmentStatus,
            timelyStatusLabel: e.timelyStatusLabel,
            hasTimely: e.hasTimely,
            test: e.isTestParticipant || e.dataSource === "MOCK" || e.dataSource === "TEST",
          }),
          role: roleOf(e.roles),
        }));
        return (
          <>
            <PageHeader
              title="Ажилтнууд"
              subtitle={`Сүүлд амжилттай шинэчилсэн: ${lastSyncAt ? formatDateTime(lastSyncAt) : "—"}`}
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
                { type: "select", name: "dept", label: "Хэлтэс", value: filters.dept, options: [{ value: "", label: "Бүх хэлтэс" }, ...departments.map((d) => ({ value: d.id, label: d.name }))] },
                { type: "select", name: "pos", label: "Албан тушаал", value: filters.pos, options: [{ value: "", label: "Бүгд" }, ...positions.map((p) => ({ value: p, label: p }))] },
                { type: "select", name: "status", label: "Ажлын төлөв", value: filters.status, options: [{ value: "", label: "Бүгд" }, { value: "active", label: "Ажиллаж байгаа" }, { value: "inactive", label: "Ажиллахгүй" }] },
                {
                  type: "select",
                  name: "access",
                  label: "Аппын хандалт",
                  value: filters.access,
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
      }}
    </Page>
  );
}
