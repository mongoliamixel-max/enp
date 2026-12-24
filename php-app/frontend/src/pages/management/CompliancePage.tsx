// Attendance compliance — PHP version only (no Next.js original). Local,
// administrator-verified schedules + read-only Timely attendance. Rules the
// Timely OpenAPI cannot support are shown as unavailable, never guessed.
import { useActionState } from "react";
import { useSearchParams } from "react-router";
import {
  assignComplianceAction,
  previewComplianceAction,
  saveComplianceScheduleAction,
  saveComplianceSettingsAction,
  toggleComplianceScheduleAction,
} from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Alert, EmptyState } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Sheet } from "@/components/ui/sheet";
import { Tabs } from "@/components/ui/tabs";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmployeePicker, type PickPerson } from "@/components/employee-picker";
import { WEEKDAY_LABELS, WEEKDAY_ORDER } from "@/lib/employee-status";
import { formatDateTime } from "@/lib/format";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

type Rule = { key: string; label: string; support: "AVAILABLE" | "UNAVAILABLE" | "PARTIAL"; reason?: string };
type Schedule = { id: string; name: string; startTime: string; endTime: string; weekdays: number[]; graceMinutes: number; checkoutWaitMinutes: number; isActive: boolean; employees: number };
type Data = {
  migrationPending: boolean;
  rules: Rule[];
  statusLabels: Record<string, string>;
  settings: { enabled: boolean; dryRun: boolean; notify: boolean; runAfter: string; repeatThreshold: number; timesheetCloseDay: string; lastRunDate: string };
  blocked: string | null;
  today: string;
  schedules: Schedule[];
  assignments: { employeeId: string; employee: string; department: string | null; scheduleId: string; schedule: string; verifiedBy: string | null; verifiedAt: string }[];
  unassigned: PickPerson[];
  results: { id: string; employeeId: string; employee: string; workDate: string; rule: string; status: string; detail: string | null; notifiedAt: string | null }[];
  status?: string;
  timesheet?: { id: string; fullName: string; issues: number }[] | null;
  people?: PickPerson[];
};

const check = "h-5 w-5 accent-[#772C7C]";
const STATUS_VARIANT: Record<string, BadgeVariant> = {
  VIOLATION: "destructive",
  OK: "success",
  HAS_REQUEST: "default",
  UNVERIFIED: "warning",
  DATA_UNAVAILABLE: "warning",
  SCHEDULE_NOT_VERIFIED: "outline",
};

function ScheduleForm({ s }: { s?: Schedule }) {
  const p = s?.id ?? "new";
  return (
    <ActionForm action={saveComplianceScheduleAction} className="space-y-3">
      {s && <input type="hidden" name="id" value={s.id} />}
      <Field label="Нэр" htmlFor={`sn-${p}`}>
        <Input id={`sn-${p}`} name="name" defaultValue={s?.name ?? ""} maxLength={120} required placeholder="Жишээ: Өдрийн ээлж" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Эхлэх цаг" htmlFor={`ss-${p}`}>
          <Input id={`ss-${p}`} name="startTime" type="time" defaultValue={s?.startTime ?? "09:00"} required />
        </Field>
        <Field label="Дуусах цаг" htmlFor={`se-${p}`} hint="Эхлэхээс өмнө бол шөнийн ээлж">
          <Input id={`se-${p}`} name="endTime" type="time" defaultValue={s?.endTime ?? "18:00"} required />
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">Ажлын өдөр</legend>
        <div className="flex flex-wrap gap-3">
          {WEEKDAY_ORDER.map((d) => (
            <label key={d} className="flex min-h-11 items-center gap-2 text-[15px]">
              <input type="checkbox" name="weekdays" value={d} defaultChecked={(s?.weekdays ?? [1, 2, 3, 4, 5]).includes(d)} className={check} /> {WEEKDAY_LABELS[d]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ирэх хүлцэл (минут)" htmlFor={`sg-${p}`}>
          <Input id={`sg-${p}`} name="graceMinutes" type="number" min={0} max={240} defaultValue={s?.graceMinutes ?? 30} />
        </Field>
        <Field label="Явсан цаг хүлээх (минут)" htmlFor={`sw-${p}`}>
          <Input id={`sw-${p}`} name="checkoutWaitMinutes" type="number" min={0} max={720} defaultValue={s?.checkoutWaitMinutes ?? 120} />
        </Field>
      </div>
      <SubmitButton className="w-full">Хадгалах</SubmitButton>
    </ActionForm>
  );
}

function Preview({ today, labels }: { today: string; labels: Record<string, string> }) {
  const [state, formAction, pending] = useActionState(previewComplianceAction, null);
  return (
    <Card className="p-3">
      <form action={formAction} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Field label="Эхлэх огноо" htmlFor="cp-from">
          <Input id="cp-from" name="from" type="date" max={today} defaultValue={today} required />
        </Field>
        <Field label="Дуусах огноо" htmlFor="cp-to">
          <Input id="cp-to" name="to" type="date" max={today} defaultValue={today} required />
        </Field>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Уншиж байна…" : "Урьдчилан харах"}
        </Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">Timely-с зөвхөн уншина. Үр дүнг хадгалахгүй, мэдэгдэл илгээхгүй. Нэг удаад 14 хоног хүртэл.</p>
      {state && (
        <div className="mt-3 space-y-2" aria-live="polite">
          <Alert variant={state.ok ? "success" : "error"}>{state.message}</Alert>
          {state.warning && <Alert variant="warning">{state.warning}</Alert>}
          {state.rows && state.rows.length > 0 && (
            <div className="max-h-96 overflow-auto">
              <Table>
                <THead>
                  <TR><TH>Огноо</TH><TH>Ажилтан</TH><TH>Дүрэм</TH><TH>Төлөв</TH><TH>Тайлбар</TH></TR>
                </THead>
                <TBody>
                  {state.rows.map((r, i) => (
                    <TR key={`${r.employeeId}-${r.workDate}-${r.rule}-${i}`}>
                      <TD className="whitespace-nowrap">{r.workDate}</TD>
                      <TD>{r.employee}</TD>
                      <TD>{r.rule}</TD>
                      <TD><Badge variant={STATUS_VARIANT[r.status] ?? "outline"}>{labels[r.status] ?? r.status}</Badge></TD>
                      <TD className="text-sm">{r.detail ?? ""}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

export default function CompliancePage() {
  useTitle("Ирцийн хяналт");
  const [sp] = useSearchParams();
  const status = sp.get("status") ?? "VIOLATION";
  const state = useApi<Data>(`/api/management/compliance?status=${encodeURIComponent(status)}`, { revive: false });
  return (
    <Page state={state}>
      {(d) => {
        const ruleBadge = (r: Rule) =>
          r.support === "AVAILABLE" ? <Badge variant="success">Боломжтой</Badge> : r.support === "PARTIAL" ? <Badge variant="warning">Хэсэгчлэн</Badge> : <Badge variant="outline">Боломжгүй</Badge>;
        return (
          <>
            <PageHeader title="Ирцийн хяналт" subtitle="Баталгаажсан локал хуваарь + Timely-ийн ирцийн мэдээлэл (зөвхөн унших). Timely-д юу ч бичихгүй, хүсэлт үүсгэх/батлахгүй." />
            {d.migrationPending && (
              <Alert variant="error" className="mb-4">
                Өгөгдлийн сангийн шинэ хүснэгт үүсээгүй байна. Серверт <code>php backend/cron/migrate.php</code> ажиллуулах эсвэл <code>backend/database/migrations</code>-ийн SQL-г phpMyAdmin-д импортлоно уу (одоо байгаа өгөгдлийг өөрчлөхгүй).
              </Alert>
            )}
            {d.blocked && <Alert variant="warning" className="mb-4">{d.blocked}. Ирцийн хяналт ажиллахгүй.</Alert>}

            <div className="grid gap-4 lg:grid-cols-2">
              <section>
                <SectionTitle>Тохиргоо</SectionTitle>
                <Card className="p-4">
                  <ActionForm action={saveComplianceSettingsAction} className="space-y-4">
                    <Switch name="enabled" defaultChecked={d.settings.enabled} label="Өдөр бүр автоматаар шалгах" description="Cron өдөрт нэг удаа өмнөх ажлын өдрийг (Даваа гарагт өмнөх долоо хоногийг) шалгана." />
                    <Switch name="dryRun" defaultChecked={d.settings.dryRun} label="Зөвхөн бүртгэх (мэдэгдэл илгээхгүй)" description="Асаалттай үед үр дүнг хадгалж, хэнд ч мэдэгдэл илгээхгүй." />
                    <Switch name="notify" defaultChecked={d.settings.notify} label="Баталгаажсан зөрчлийн талаар ажилтанд мэдэгдэх" description="«Зөвхөн бүртгэх» унтраалттай үед л ажиллана. Тодорхойгүй, мэдээлэлгүй тохиолдолд хэзээ ч илгээхгүй." />
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Шалгах цаг" htmlFor="c-run">
                        <Input id="c-run" name="runAfter" type="time" defaultValue={d.settings.runAfter} />
                      </Field>
                      <Field label="D: 14 хоногт зөрчил" htmlFor="c-rep">
                        <Input id="c-rep" name="repeatThreshold" type="number" min={2} max={14} defaultValue={d.settings.repeatThreshold} />
                      </Field>
                      <Field label="I: хаалтын өдөр" htmlFor="c-close" hint="Сарын өдөр, хоосон = унтраалттай">
                        <Input id="c-close" name="timesheetCloseDay" type="number" min={1} max={31} defaultValue={d.settings.timesheetCloseDay} />
                      </Field>
                    </div>
                    <Field label="Мэдэгдэл илгээхийг идэвхжүүлэхэд ИЛГЭЭХ гэж бичнэ үү" htmlFor="c-confirm">
                      <Input id="c-confirm" name="confirm" autoComplete="off" />
                    </Field>
                    <SubmitButton className="w-full">Хадгалах</SubmitButton>
                    {d.settings.lastRunDate && <p className="text-sm text-muted-foreground">Сүүлд автоматаар шалгасан: {d.settings.lastRunDate}</p>}
                  </ActionForm>
                </Card>
              </section>

              <section>
                <SectionTitle>Дүрмүүд</SectionTitle>
                <Card className="divide-y divide-border px-4">
                  {d.rules.map((r) => (
                    <div key={r.key} className="flex items-start justify-between gap-3 py-2.5">
                      <span className="min-w-0">
                        <span className="block font-semibold">{r.key}. {r.label}</span>
                        {r.reason && <span className="block text-sm text-muted-foreground">{r.reason}</span>}
                      </span>
                      {ruleBadge(r)}
                    </div>
                  ))}
                  <p className="py-2.5 text-sm text-muted-foreground">Timely-ийн алдаа, хоосон хариу, уншигдаагүй хүсэлтийг зөрчил гэж үзэхгүй. Хуваарь баталгаажаагүй ажилтныг шалгахгүй.</p>
                </Card>
              </section>
            </div>

            {!d.migrationPending && (
              <>
                <SectionTitle count={d.schedules.length} action={<Sheet trigger="+ Хуваарь" title="Шинэ хуваарь"><ScheduleForm /></Sheet>}>Ажлын хуваарь</SectionTitle>
                {d.schedules.length ? (
                  <Table>
                    <THead>
                      <TR><TH>Нэр</TH><TH>Цаг</TH><TH>Өдөр</TH><TH className="text-right">Ажилтан</TH><TH>Төлөв</TH><TH><span className="sr-only">Үйлдэл</span></TH></TR>
                    </THead>
                    <TBody>
                      {d.schedules.map((s) => (
                        <TR key={s.id}>
                          <TD className="font-semibold">{s.name}</TD>
                          <TD className="whitespace-nowrap">{s.startTime}–{s.endTime}{s.endTime <= s.startTime ? " (шөнө)" : ""}</TD>
                          <TD>{WEEKDAY_ORDER.filter((x) => s.weekdays.includes(x)).map((x) => WEEKDAY_LABELS[x]).join(", ")}</TD>
                          <TD className="text-right tabular-nums">{s.employees}</TD>
                          <TD><Badge variant={s.isActive ? "success" : "outline"}>{s.isActive ? "Идэвхтэй" : "Идэвхгүй"}</Badge></TD>
                          <TD className="whitespace-nowrap text-right">
                            <span className="inline-flex gap-2">
                              <Sheet trigger="Засах" triggerClassName="h-8" title="Хуваарь засах"><ScheduleForm s={s} /></Sheet>
                              <ActionForm action={toggleComplianceScheduleAction.bind(null, s.id)}>
                                <SubmitButton size="sm" variant="ghost">{s.isActive ? "Идэвхгүй болгох" : "Идэвхжүүлэх"}</SubmitButton>
                              </ActionForm>
                            </span>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <EmptyState title="Хуваарь алга" text="Timely API ажлын хуваарь өгдөггүй тул энд хуваариа үүсгэж, ажилтан бүрт баталгаажуулна." />
                )}

                <SectionTitle count={d.assignments.length}>Хуваарь баталгаажуулах</SectionTitle>
                <Card className="p-4">
                  <ActionForm action={assignComplianceAction} className="space-y-3">
                    <EmployeePicker name="employeeIds" label="Ажилтан" people={[...d.unassigned, ...(d.people ?? []).filter((p) => !d.unassigned.some((u) => u.id === p.id))]} placeholder="Ажилтан сонгох" hint={`${d.unassigned.length} ажилтанд хуваарь баталгаажаагүй (шалгахгүй).`} />
                    <Field label="Хуваарь" htmlFor="ca-s">
                      <Select id="ca-s" name="scheduleId" defaultValue="">
                        <option value="">— Хуваарийг хасах —</option>
                        {d.schedules.filter((s) => s.isActive).map((s) => (
                          <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>
                        ))}
                      </Select>
                    </Field>
                    <label className="flex min-h-11 items-start gap-3 text-[15px]">
                      <input type="checkbox" name="confirmVerified" className={`mt-0.5 ${check}`} />
                      Сонгосон ажилтнуудын бодит ажлын хуваарь үүнтэй таарч байгааг шалгасан.
                    </label>
                    <SubmitButton variant="outline" className="w-full">Хадгалах</SubmitButton>
                  </ActionForm>
                  {d.assignments.length > 0 && (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm font-semibold text-primary">Баталгаажсан ажилтнууд ({d.assignments.length})</summary>
                      <div className="mt-2 max-h-72 overflow-auto">
                        <Table>
                          <THead><TR><TH>Ажилтан</TH><TH>Хэлтэс</TH><TH>Хуваарь</TH><TH>Баталгаажуулсан</TH></TR></THead>
                          <TBody>
                            {d.assignments.map((a) => (
                              <TR key={a.employeeId}>
                                <TD>{a.employee}</TD>
                                <TD>{a.department ?? "—"}</TD>
                                <TD>{a.schedule}</TD>
                                <TD className="text-sm">{a.verifiedBy ?? "—"} · {formatDateTime(a.verifiedAt)}</TD>
                              </TR>
                            ))}
                          </TBody>
                        </Table>
                      </div>
                    </details>
                  )}
                </Card>

                <SectionTitle>Урьдчилан харах (dry run)</SectionTitle>
                <Preview today={d.today} labels={d.statusLabels} />

                {d.timesheet && (
                  <>
                    <SectionTitle count={d.timesheet.length}>I. Цагийн тайлан хаалт — зөрчилтэй ажилтнууд (энэ сар)</SectionTitle>
                    <Card className="divide-y divide-border px-4">
                      {d.timesheet.map((t) => (
                        <p key={t.id} className="flex justify-between py-2 text-[15px]"><span>{t.fullName}</span><span className="tabular-nums">{t.issues}</span></p>
                      ))}
                    </Card>
                  </>
                )}

                <SectionTitle count={d.results.length}>Сүүлийн 30 хоногийн үр дүн</SectionTitle>
                <Tabs
                  label="Төлөв"
                  active={d.status ?? "VIOLATION"}
                  items={[
                    { key: "VIOLATION", label: "Зөрчил", href: "/management/compliance?status=VIOLATION" },
                    { key: "UNVERIFIED", label: "Тодорхойгүй", href: "/management/compliance?status=UNVERIFIED" },
                    { key: "DATA_UNAVAILABLE", label: "Мэдээлэлгүй", href: "/management/compliance?status=DATA_UNAVAILABLE" },
                    { key: "HAS_REQUEST", label: "Хүсэлттэй", href: "/management/compliance?status=HAS_REQUEST" },
                    { key: "ALL", label: "Бүгд", href: "/management/compliance?status=ALL" },
                  ]}
                />
                {d.results.length ? (
                  <Table>
                    <THead><TR><TH>Огноо</TH><TH>Ажилтан</TH><TH>Дүрэм</TH><TH>Төлөв</TH><TH>Тайлбар</TH><TH>Мэдэгдсэн</TH></TR></THead>
                    <TBody>
                      {d.results.map((r) => (
                        <TR key={r.id}>
                          <TD className="whitespace-nowrap">{r.workDate}</TD>
                          <TD>{r.employee}</TD>
                          <TD>{r.rule}</TD>
                          <TD><Badge variant={STATUS_VARIANT[r.status] ?? "outline"}>{d.statusLabels[r.status] ?? r.status}</Badge></TD>
                          <TD className="text-sm">{r.detail ?? ""}</TD>
                          <TD className="whitespace-nowrap text-sm">{r.notifiedAt ? formatDateTime(r.notifiedAt) : "—"}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <EmptyState title="Үр дүн алга" />
                )}
              </>
            )}
          </>
        );
      }}
    </Page>
  );
}
