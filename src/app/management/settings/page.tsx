import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { appConfig, validateEnv } from "@/server/env";
import { getSettings, intSetting, jsonList } from "@/server/settings";
import { createDepartmentAction, runJobsAction, saveSystemSettingsAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { formatDateTime, ubDayKey } from "@/lib/format";
import { btgtEnv, missingConfig } from "@/server/btgt/config";
import { btgtCan } from "@/server/btgt/permissions";
import { BtgtFeasibilityPanel } from "./btgt-feasibility";

export const generateMetadata = adminTitle("Системийн тохиргоо");

const STEP_LABELS: Record<string, string> = {
  scheduledNotifications: "Товлосон мэдэгдэл",
  employeeSync: "Ажилтны синк",
  ATTENDANCE_CHECK_IN: "Ирсэн цагийн сануулга",
  ATTENDANCE_CHECK_OUT: "Явсан цагийн сануулга",
  TIMELY_REQUEST_NEW: "Шинэ хүсэлтийн мэдэгдэл",
  btgtSync: "BTGT борлуулалтын таталт",
  deadlineReminders: "Хугацааны сануулга",
  outbox: "Мэдэгдлийн дараалал",
};

function stepsText(raw: string | null): string {
  if (!raw) return "—";
  try {
    const s = JSON.parse(raw) as Record<string, unknown>;
    if (typeof s.message === "string") return s.message;
    if (typeof s.error === "string" && Object.keys(s).length === 1) return `Алдаа: ${s.error}`;
    const steps = Object.entries(s);
    if (!steps.length) return "—";
    const bad = steps.filter(([, v]) => {
      const o = v as { error?: unknown; status?: unknown } | null;
      return Boolean(o && (o.error || o.status === "ERROR"));
    });
    return bad.length ? `Алдаатай: ${bad.map(([k]) => STEP_LABELS[k] ?? k).join(", ")}` : `${steps.length} алхам хэвийн`;
  } catch {
    return "—";
  }
}

const RUN_STATUS: Record<string, { label: string; variant: "success" | "warning" | "destructive" | "default" | "outline" }> = {
  SUCCESS: { label: "Амжилттай", variant: "success" },
  PARTIAL: { label: "Хэсэгчлэн", variant: "warning" },
  FAILED: { label: "Алдаатай", variant: "destructive" },
  RUNNING: { label: "Явагдаж байна", variant: "default" },
  LOCKED: { label: "Давхцсан тул алгассан", variant: "outline" },
};

/** "operator" -> "op•••r": enough to recognise the account, never the full name. */
function maskUser(u: string): string {
  if (!u) return "";
  if (u.length <= 3) return "•••";
  return `${u.slice(0, 2)}•••${u.slice(-1)}`;
}

export default async function SettingsPage() {
  const me = await adminPage();
  const btgt = btgtEnv();
  const [s, departments, runs, btgtConn] = await Promise.all([
    getSettings(),
    prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, _count: { select: { employees: { where: { isActive: true } } } } } }),
    prisma.jobRun.findMany({ orderBy: { startedAt: "desc" }, take: 15 }),
    prisma.btgtConnection.findUnique({ where: { id: "default" }, select: { status: true, lastLoginAt: true } }),
  ]);
  const issues = validateEnv();
  const app = appConfig();

  return (
    <>
      <PageHeader title="Системийн тохиргоо" />
      {issues.length > 0 && (
        <div className="mb-4 space-y-2">
          {issues.map((i) => (
            <Alert key={i.message} variant={i.level === "error" ? "error" : "warning"}>
              {i.message}
            </Alert>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section>
          <SectionTitle>Ерөнхий тохиргоо</SectionTitle>
          <Card className="p-4">
            <ActionForm action={saveSystemSettingsAction} className="space-y-4">
              <Switch name="requireTimely" defaultChecked={s["employees.requireTimely"] !== "false"} label="Зөвхөн Timely-тэй холбогдсон ажилтан" description="Ажил оноох, мэдэгдэл илгээх жагсаалтад зөвхөн Timely-с ирсэн ажилтнууд харагдана." />
              <Field label="Ажлын бус өдрүүд (баяр, нөхөх амралт)" htmlFor="nonWorkingDates" hint="ЖЖЖЖ-СС-ӨӨ, таслал эсвэл шинэ мөрөөр. Эдгээр өдөр ирцийн сануулга илгээхгүй.">
                <Textarea id="nonWorkingDates" name="nonWorkingDates" rows={3} defaultValue={jsonList(s["attendance.nonWorkingDates"]).join("\n")} placeholder={"2026-12-29\n2027-01-01"} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Сануулгын хоцролтын хязгаар (минут)" htmlFor="windowMinutes" hint="Cron хоцорвол энэ хугацаанаас хойш илгээхгүй.">
                  <Input id="windowMinutes" name="windowMinutes" type="number" min={10} max={240} defaultValue={intSetting(s["attendance.windowMinutes"], 60, 10, 240)} />
                </Field>
                <Field label="Хугацаа дөхсөн сануулга (цаг)" htmlFor="dueSoonHours">
                  <Input id="dueSoonHours" name="dueSoonHours" type="number" min={1} max={168} defaultValue={intSetting(s["notify.dueSoonHours"], 24, 1, 168)} />
                </Field>
              </div>
              <Field label="Олон хүнд илгээхэд тоо бичиж баталгаажуулах босго" htmlFor="confirmAbove">
                <Input id="confirmAbove" name="confirmAbove" type="number" min={1} max={1000} defaultValue={intSetting(s["notify.confirmAbove"], 20, 1, 1000)} />
              </Field>
              <SubmitButton className="w-full">Хадгалах</SubmitButton>
            </ActionForm>
          </Card>
        </section>

        <section>
          <SectionTitle count={departments.length}>Хэлтэс</SectionTitle>
          <Card className="p-4">
            <p className="mb-3 text-sm text-muted-foreground">Хэлтсүүд ихэвчлэн Timely синкээр үүснэ.</p>
            <ul className="mb-4 max-h-72 divide-y divide-border overflow-y-auto">
              {departments.map((d) => (
                <li key={d.id} className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
                  <span>{d.name}</span>
                  <span className="text-sm text-muted-foreground">{d._count.employees} ажилтан</span>
                </li>
              ))}
            </ul>
            <ActionForm action={createDepartmentAction} className="flex gap-2">
              <Input name="name" placeholder="Шинэ хэлтсийн нэр" maxLength={80} aria-label="Шинэ хэлтсийн нэр" required />
              <SubmitButton variant="outline">Нэмэх</SubmitButton>
            </ActionForm>
          </Card>
        </section>
      </div>

      <section id="jobs">
        <SectionTitle>Товлосон ажил (cron)</SectionTitle>
        <Card className="space-y-3 p-4 text-[15px]">
          <p>
            Сервер дээр cron <b>5 минут тутам</b> <code className="rounded bg-muted px-1.5 py-0.5 text-sm">npm run jobs:run</code> ажиллуулна (заавар: docs/CPANEL_DEPLOYMENT_MN.md). Нэг зэрэг хоёр удаа ажиллахгүй (өгөгдлийн сангийн түгжээ).
          </p>
          <p className="text-muted-foreground">Апп доторх scheduler: {process.env.SCHEDULER_ENABLED === "true" ? "асаалттай (зөвхөн хөгжүүлэлтэд)" : "унтраалттай (cron ашиглана)"} · Хаяг: {app.appUrl}</p>
          <div className="flex flex-wrap gap-2">
            <ActionForm action={runJobsAction} showSuccessInline>
              <input type="hidden" name="mode" value="dry" />
              <SubmitButton variant="outline" pendingText="Шалгаж байна…">
                Шалгах (юу ч илгээхгүй)
              </SubmitButton>
            </ActionForm>
            <ActionForm action={runJobsAction} showSuccessInline>
              <input type="hidden" name="mode" value="run" />
              <SubmitButton variant="outline" pendingText="Ажиллаж байна…">
                Одоо ажиллуулах
              </SubmitButton>
            </ActionForm>
          </div>
        </Card>
        {runs.length > 0 && (
          <div className="mt-3">
            <Table>
              <THead>
                <TR>
                  <TH>Эхэлсэн</TH>
                  <TH>Хэн</TH>
                  <TH>Төлөв</TH>
                  <TH>Алхмууд</TH>
                  <TH>Хугацаа</TH>
                </TR>
              </THead>
              <TBody>
                {runs.map((r) => {
                  const st = RUN_STATUS[r.status] ?? RUN_STATUS.RUNNING;
                  return (
                    <TR key={r.id}>
                      <TD className="whitespace-nowrap">{formatDateTime(r.startedAt)}</TD>
                      <TD>
                        {r.trigger === "CRON" ? "Cron" : r.trigger === "MANUAL" ? "Гараар" : "Апп"}
                        {r.dryRun ? " (шалгалт)" : ""}
                      </TD>
                      <TD>
                        <Badge variant={st.variant}>{st.label}</Badge>
                      </TD>
                      <TD className="text-sm">{stepsText(r.summary)}</TD>
                      <TD className="whitespace-nowrap text-sm">{r.finishedAt ? `${Math.max(0, Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 100) / 10)} сек` : "—"}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
        )}
      </section>

      {btgtCan(me, "btgt.manage") && (
        <section id="btgt-feasibility" className="mt-8">
          <h2 className="mb-1 text-lg font-bold">BTGT интеграц → Системийн боломж судлах</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Техникийн боломжийн судалгаа (PoC). BTGT-ийн мэдээллийг зөвхөн уншина, MariaDB-д импортлохгүй, BTGT руу юу ч бичихгүй. Зөвхөн админ гараар ажиллуулна.
          </p>
          <BtgtFeasibilityPanel
            info={{
              baseUrl: URL.canParse(btgt.baseUrl) ? new URL(btgt.baseUrl).origin : "Хаяг буруу",
              maskedUser: maskUser(btgt.username),
              missing: missingConfig(btgt),
              status: btgtConn?.status ?? "DISCONNECTED",
              lastLoginAt: btgtConn?.lastLoginAt ? formatDateTime(btgtConn.lastLoginAt) : null,
              explorerPages: btgt.explorerPages.length,
              writeRequested: btgt.writeRequested,
              today: ubDayKey(new Date()),
            }}
          />
        </section>
      )}
    </>
  );
}
