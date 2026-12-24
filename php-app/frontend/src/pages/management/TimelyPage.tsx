// src/app/management/timely/page.tsx
import {
  activateNotificationsAction,
  attendanceSummaryAction,
  checkAttendanceAction,
  deactivateNotificationsAction,
  previewAutomationAction,
  resumeQueueAction,
  saveAutomationRuleAction,
  saveSyncSettingsAction,
  sendTestNotificationAction,
  setAllowlistAction,
  setTestModeAction,
  syncEmployeesAction,
  testConnectionAction,
} from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Field, Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { EmployeePicker } from "@/components/employee-picker";
import { formatDateTime } from "@/lib/format";
import { intSetting } from "@/lib/settings";
import { RULE_LABELS } from "@/lib/employee-status";
import { AutomationCard, type RuleView } from "@/app/management/timely/automation-card";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

const SKIP_TEXT: Record<string, string> = {
  RECORDED: "цаг бүртгэгдсэн",
  HAS_REQUEST: "хүсэлт/чөлөөтэй",
  REQUESTS_UNREADABLE: "хүсэлт тодорхойгүй",
  NO_CHECK_IN: "ирсэн цаггүй",
  NO_DATA: "ирцийн мэдээлэл алга",
  API_ERROR: "Timely алдаа",
  NOT_IN_TIMELY: "Timely-д олдоогүй",
  NOT_CHECKED: "шалгаагүй",
  CALL_LIMIT: "хязгаар",
  ALREADY_SENT: "өмнө илгээсэн",
};

type AttendanceSummary = { status?: string; reason?: string; date?: string; stage?: number; candidates?: number; reminded?: number; skipped?: Record<string, number> };

function summaryText(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as AttendanceSummary;
    if (s.status === "SKIPPED") return `Алгассан: ${s.reason ?? ""}`;
    const parts = [`${s.date ?? ""} ${s.stage ? `${s.stage}-р сануулга` : ""}`.trim(), `${s.candidates ?? 0} шалгасан`, `${s.reminded ?? 0} илгээсэн`];
    const skipped = Object.entries(s.skipped ?? {}).map(([k, v]) => `${SKIP_TEXT[k] ?? k} ${v}`);
    if (skipped.length) parts.push(`алгассан: ${skipped.join(", ")}`);
    if (s.status === "ERROR" && s.reason) parts.push(`алдаа: ${s.reason}`);
    return parts.filter(Boolean).join(" · ");
  } catch {
    return null;
  }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <span className="text-[15px] text-muted-foreground">{label}</span>
      <span className="text-[15px] font-medium sm:text-right">{children}</span>
    </div>
  );
}

type Person = { id: string; name: string; department: string | null; departmentId: string | null; position: string | null };
type ApiRule = Omit<RuleView, "name" | "description" | "supported" | "lastRun" | "lastSummary"> & { lastRunAt: string | null; lastRunSummary: string | null };
type Data = {
  today: string;
  env: { baseUrl: string; hasKey: boolean; keySource: string; notificationsEnabled: boolean; employeeSyncEnabled: boolean; automationEnabled: boolean; mock: boolean };
  mock: boolean;
  settings: Record<string, string>;
  scopes: string[];
  checked: boolean;
  live: boolean;
  allow: string[];
  testLimit: number;
  requiredScopes: string[];
  optionalScopes: string[];
  allScopes: string[];
  scopePurpose: Record<string, string>;
  rules: ApiRule[];
  departments: { id: string; name: string }[];
  people: Person[];
  automationPeople: Person[];
  lastSync: { status: string; message: string | null; startedAt: string } | null;
  syncOk: { ok: boolean; message?: string };
};

export default function TimelyPage() {
  useTitle("Timely тохиргоо");
  const state = useApi<Data>("/api/management/timely", { revive: false });
  return (
    <Page state={state}>
      {(d) => {
        const { env, mock, settings: s, scopes, checked, live, allow, people, automationPeople, departments, lastSync, syncOk, today } = d;
        const now = new Date();
        const missing = mock ? [] : d.requiredScopes.filter((x) => !scopes.includes(x));
        let quota: { sends?: { limit: number; remaining: number }; at?: string } | null = null;
        let attCheck: { ok: boolean; at: string; message: string } | null = null;
        try {
          quota = s["timely.quota"] ? JSON.parse(s["timely.quota"]) : null;
        } catch {}
        try {
          attCheck = s["timely.attendanceCheck"] ? JSON.parse(s["timely.attendanceCheck"]) : null;
        } catch {}
        const paused = s["timely.notifyPausedUntil"] && new Date(s["timely.notifyPausedUntil"]) > now;
        const testMode = s["timely.notifyTestMode"] !== "false";
        const views: RuleView[] = d.rules.map((r) => ({
          ...r,
          name: RULE_LABELS[r.key]?.name ?? r.key,
          description: RULE_LABELS[r.key]?.description ?? "",
          supported: r.attendance,
          lastRun: r.lastRunAt ? formatDateTime(r.lastRunAt) : null,
          lastSummary: summaryText(r.lastRunSummary),
          nextRun: r.nextRun ? formatDateTime(r.nextRun) : null,
        }));

        return (
          <>
            <PageHeader title="Timely тохиргоо" subtitle="Timely OpenAPI холболт, ажилтны синк, мэдэгдэл ба автомат сануулга. API түлхүүрийг зөвхөн сервер уншина." />

            {mock && <Alert variant="warning" className="mb-4">Туршилтын (MOCK) горим: түлхүүр тохируулаагүй эсвэл TIMELY_MOCK=true. Жинхэнэ Timely-д юу ч илгээхгүй.</Alert>}
            {paused && (
              <Alert variant="error" className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <span>
                  Мэдэгдлийн дараалал {formatDateTime(s["timely.notifyPausedUntil"])} хүртэл зогссон ({s["timely.notifyPauseReason"] === "QUOTA" ? "өдрийн квот дууссан" : s["timely.notifyPauseReason"] === "AUTH" ? "нэвтрэлт/эрхийн алдаа" : "хурдны хязгаар"}).
                </span>
                <ActionForm action={resumeQueueAction}>
                  <SubmitButton size="sm" variant="outline">
                    Үргэлжлүүлэх
                  </SubmitButton>
                </ActionForm>
              </Alert>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <section>
                <SectionTitle>API холболт</SectionTitle>
                <Card className="divide-y divide-border px-4">
                  <Row label="Холболтын төлөв">
                    {mock ? <Badge variant="warning">Туршилт (MOCK)</Badge> : !checked ? <Badge>Шалгаагүй</Badge> : s["timely.lastApiErrorAt"] && s["timely.lastApiErrorAt"] > (s["timely.lastApiSuccessAt"] || "") ? <Badge variant="destructive">Алдаатай</Badge> : <Badge variant="success">Холбогдсон</Badge>}
                  </Row>
                  <Row label="Түлхүүрийн эх үүсвэр">{env.hasKey ? "Серверийн орчны хувьсагч (.env)" : "Хувийн .env файлын TIMELY_API_KEY утгыг шалгана уу"}</Row>
                  {!mock && env.hasKey && !checked && <p className="py-2 text-sm">Энэ түлхүүрийн эрхийг шалгаагүй байна. Холболт шалгах товчийг дарна уу.</p>}
                  {checked && s["timely.companyName"] && <Row label="Байгууллага">{s["timely.companyName"]}</Row>}
                  <Row label="Орчны тохиргоо">
                    <span className="flex flex-wrap gap-1 sm:justify-end">
                      <Badge variant={env.hasKey ? "success" : "outline"}>API түлхүүр {env.hasKey ? "тохируулсан" : "алга"}</Badge>
                      <Badge variant={env.employeeSyncEnabled ? "success" : "outline"}>Синк {env.employeeSyncEnabled ? "асаалттай" : "унтраалттай"}</Badge>
                      <Badge variant={env.notificationsEnabled ? "success" : "outline"}>Мэдэгдэл {env.notificationsEnabled ? "асаалттай" : "унтраалттай"}</Badge>
                      <Badge variant={env.automationEnabled ? "success" : "outline"}>Автомат {env.automationEnabled ? "асаалттай" : "унтраалттай"}</Badge>
                    </span>
                  </Row>
                  <Row label="Сүүлд амжилттай API хүсэлт">{s["timely.lastApiSuccessAt"] ? formatDateTime(s["timely.lastApiSuccessAt"]) : "—"}</Row>
                  {checked && s["timely.lastApiError"] && s["timely.lastApiErrorAt"] > (s["timely.lastApiSuccessAt"] || "") && (
                    <Row label="Сүүлийн алдаа">
                      <span className="text-destructive">
                        {formatDateTime(s["timely.lastApiErrorAt"])} · {s["timely.lastApiError"]}
                      </span>
                    </Row>
                  )}
                  <Row label="Ажилтны сүүлийн синк">{s["timely.lastSyncAt"] ? formatDateTime(s["timely.lastSyncAt"]) : "—"}</Row>
                  <Row label="Ирцийн сүүлийн шалгалт">{s["timely.lastAttendanceAt"] ? formatDateTime(s["timely.lastAttendanceAt"]) : "—"}</Row>
                  <Row label="Өнөөдрийн мэдэгдлийн квот">
                    {quota?.sends ? (
                      <>
                        {quota.sends.remaining} / {quota.sends.limit} үлдсэн
                        <span className="block text-sm font-normal text-muted-foreground">CRM системтэй хуваалцдаг. {quota.at ? `Шинэчилсэн: ${formatDateTime(quota.at)}` : ""}</span>
                      </>
                    ) : (
                      "Мэдэгдэл илгээсний дараа харагдана"
                    )}
                  </Row>
                </Card>
              </section>

              <section>
                <SectionTitle>Түлхүүрийн эрх (scope)</SectionTitle>
                <Card className="divide-y divide-border px-4">
                  {d.allScopes.map((sc) => {
                    const has = scopes.includes(sc);
                    const optional = d.optionalScopes.includes(sc);
                    return (
                      <div key={sc} className="flex items-start justify-between gap-3 py-3">
                        <span className="min-w-0">
                          <span className="block font-mono text-sm">{sc}</span>
                          <span className="block text-sm text-muted-foreground">{d.scopePurpose[sc]}</span>
                        </span>
                        {!checked ? <Badge>Шалгаагүй</Badge> : has ? <Badge variant="success">Байгаа</Badge> : optional ? <Badge variant="outline">Заавал биш</Badge> : <Badge variant="destructive">Алга</Badge>}
                      </div>
                    );
                  })}
                  {checked && missing.length > 0 && <p className="py-3 text-sm text-muted-foreground">Дутуу эрхийг Timely Admin дээр API түлхүүрт нэмж өгөх шаардлагатай. Түлхүүрийг солих шаардлагагүй бол серверийн тохиргоо өөрчлөгдөхгүй.</p>}
                  {checked && s["timely.scopesCheckedAt"] && <p className="py-3 text-sm text-muted-foreground">Шалгасан: {formatDateTime(s["timely.scopesCheckedAt"])}</p>}
                </Card>
              </section>
            </div>

            <SectionTitle>Ажилтны ирцийн товчоо</SectionTitle>
            <Card className="p-3">
              <ActionForm action={attendanceSummaryAction} showSuccessInline>
                <div className="grid items-end gap-2 sm:grid-cols-2 xl:grid-cols-5">
                  <Field label="Хайх төрөл" htmlFor="summary-type">
                    <Select id="summary-type" name="lookup">
                      <option value="phone">Утасны дугаар</option>
                      <option value="workerId">Timely ажилтны дугаар</option>
                    </Select>
                  </Field>
                  <Field label="Дугаар" htmlFor="summary-id">
                    <Input id="summary-id" name="identifier" type="tel" required autoComplete="off" />
                  </Field>
                  <Field label="Эхлэх огноо" htmlFor="summary-from">
                    <Input id="summary-from" name="dateFrom" type="date" defaultValue={today.slice(0, 8) + "01"} required />
                  </Field>
                  <Field label="Дуусах огноо" htmlFor="summary-to">
                    <Input id="summary-to" name="dateTo" type="date" defaultValue={today} required />
                  </Field>
                  <SubmitButton pendingText="Уншиж байна…">Товчоо харах</SubmitButton>
                </div>
              </ActionForm>
            </Card>

            <SectionTitle>Үйлдэл</SectionTitle>
            <Card className="p-4">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <ActionForm action={testConnectionAction} showSuccessInline>
                  <SubmitButton variant="outline" className="w-full" pendingText="Шалгаж байна…">
                    Холболт шалгах
                  </SubmitButton>
                </ActionForm>
                <ActionForm action={syncEmployeesAction} showSuccessInline>
                  <SubmitButton variant="outline" className="w-full" pendingText="Шинэчилж байна…">
                    Ажилтны мэдээлэл шинэчлэх
                  </SubmitButton>
                  {!syncOk.ok && <p className="mt-2 text-sm text-muted-foreground">{syncOk.message}</p>}
                </ActionForm>
                <ActionForm action={checkAttendanceAction} showSuccessInline>
                  <SubmitButton variant="outline" className="w-full" pendingText="Шалгаж байна…">
                    Ирцийн мэдээлэл шалгах
                  </SubmitButton>
                  {attCheck && (
                    <p className={`mt-2 text-sm ${attCheck.ok ? "text-success" : "text-muted-foreground"}`}>
                      {formatDateTime(attCheck.at)}: {attCheck.message}
                    </p>
                  )}
                </ActionForm>
                {!live || (testMode && !allow.length) ? (
                  <a className="block rounded-md bg-warning-soft px-3 py-2 text-sm text-warning underline" href="#delivery">
                    {!live ? "Туршилтаар илгээхийн өмнө бодит илгээлтийг идэвхжүүлнэ үү." : "Туршилтын жагсаалтад ажилтан нэмнэ үү."}
                  </a>
                ) : (
                  <Sheet trigger="Туршилтын мэдэгдэл илгээх" triggerClassName="w-full" title="Туршилтын мэдэгдэл" description="Зөвхөн нэг хүнд, таны баталгаажуулснаар илгээнэ. Timely-н өдрийн квотоос 1 хасагдана.">
                    <ActionForm action={sendTestNotificationAction} className="space-y-4">
                      <EmployeePicker name="employeeId" label="Хүлээн авагч" multiple={false} people={testMode ? people.filter((p) => allow.includes(p.id)) : people} placeholder="Ажилтан сонгох" />
                      <label className="flex min-h-11 items-start gap-3 text-[15px]">
                        <input type="checkbox" name="confirmTest" className="mt-0.5 h-5 w-5 accent-[#772C7C]" />
                        Сонгосон хүнд туршилтын мэдэгдэл илгээхийг зөвшөөрч байна.
                      </label>
                      <SubmitButton className="w-full">Илгээх</SubmitButton>
                    </ActionForm>
                  </Sheet>
                )}
              </div>
            </Card>

            <div className="mt-2 grid gap-4 lg:grid-cols-2">
              <section id="delivery" className="scroll-mt-20">
                <SectionTitle>Мэдэгдэл илгээх эрх</SectionTitle>
                <Card className="space-y-4 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {live ? <Badge variant="success">Жинхэнэ мэдэгдэл идэвхтэй</Badge> : <Badge>Зөвхөн бүртгэнэ (илгээхгүй)</Badge>}
                    {live && (testMode ? <Badge variant="warning">Туршилтын горим</Badge> : <Badge variant="primary">Бүх хүлээн авагчид</Badge>)}
                  </div>
                  {!live ? (
                    <Sheet trigger="Жинхэнэ мэдэгдэл идэвхжүүлэх" triggerClassName="w-full" title="Жинхэнэ мэдэгдэл идэвхжүүлэх" description="Идэвхжүүлсний дараа Timely апп руу бодит мэдэгдэл очно. Эхэндээ туршилтын горимд зөвхөн сонгосон ажилтнуудад очно.">
                      <ActionForm action={activateNotificationsAction} className="space-y-3">
                        <Field label="Баталгаажуулахын тулд ИДЭВХЖҮҮЛЭХ гэж бичнэ үү" htmlFor="confirm-activate">
                          <Input id="confirm-activate" name="confirm" autoComplete="off" />
                        </Field>
                        <SubmitButton className="w-full">Идэвхжүүлэх</SubmitButton>
                      </ActionForm>
                    </Sheet>
                  ) : (
                    <div className="space-y-3">
                      {testMode ? (
                        <Sheet trigger="Туршилтын горимыг унтраах" triggerClassName="w-full" title="Бүх хүлээн авагчид илгээх үү?" description="Туршилтын горимыг унтраавал мэдэгдэл сонгосон бүх хүлээн авагчид очно.">
                          <ActionForm action={setTestModeAction} className="space-y-3">
                            <input type="hidden" name="mode" value="off" />
                            <Field label="Баталгаажуулахын тулд БҮГД гэж бичнэ үү" htmlFor="confirm-all">
                              <Input id="confirm-all" name="confirm" autoComplete="off" />
                            </Field>
                            <SubmitButton variant="destructive" className="w-full">
                              Унтраах
                            </SubmitButton>
                          </ActionForm>
                        </Sheet>
                      ) : (
                        <ActionForm action={setTestModeAction}>
                          <input type="hidden" name="mode" value="on" />
                          <SubmitButton variant="outline" className="w-full">
                            Туршилтын горим асаах
                          </SubmitButton>
                        </ActionForm>
                      )}
                      <ActionForm action={deactivateNotificationsAction}>
                        <SubmitButton variant="ghost" className="w-full text-destructive">
                          Жинхэнэ мэдэгдлийг зогсоох
                        </SubmitButton>
                      </ActionForm>
                    </div>
                  )}
                  <ActionForm action={setAllowlistAction} className="space-y-3 border-t border-border pt-4">
                    <EmployeePicker name="allow" label={`Туршилтын жагсаалт (${d.testLimit} хүртэл)`} people={people} defaultSelected={allow} hint="Туршилтын горимд зөвхөн эдгээр хүнд бодитоор илгээнэ." />
                    <SubmitButton variant="outline" className="w-full">
                      Жагсаалт хадгалах
                    </SubmitButton>
                  </ActionForm>
                </Card>
              </section>

              <section>
                <SectionTitle>Ажилтны синк</SectionTitle>
                <Card className="p-4">
                  {lastSync && (
                    <p className="mb-3 text-[15px] text-muted-foreground">
                      Сүүлийн оролдлого: {formatDateTime(lastSync.startedAt)} · {lastSync.status === "SUCCESS" ? "амжилттай" : "амжилтгүй"}
                      {lastSync.message ? ` · ${lastSync.message}` : ""}
                    </p>
                  )}
                  <ActionForm action={saveSyncSettingsAction} className="space-y-4">
                    <Switch name="autoEnabled" defaultChecked={s["sync.autoEnabled"] === "true"} label="Автоматаар шинэчлэх" description="Cron ажиллах бүрт хугацаа болсон эсэхийг шалгана." />
                    <Field label="Давтамж (минут)" htmlFor="intervalMinutes" hint="5–10080. Анхдагч 15.">
                      <Input id="intervalMinutes" name="intervalMinutes" type="number" min={5} max={10080} defaultValue={intSetting(s["sync.intervalMinutes"], 15, 5, 10080)} />
                    </Field>
                    <Switch name="autoDeactivate" defaultChecked={s["sync.autoDeactivate"] !== "false"} label="Гарсан ажилтны хандалтыг хаах" description="Зөвхөн бүрэн амжилттай синкийн дараа. Түүх хадгалагдана." />
                    <Field label="Хэдэн удаа дараалан олдохгүй бол хаах" htmlFor="missingThreshold">
                      <Input id="missingThreshold" name="missingThreshold" type="number" min={1} max={10} defaultValue={intSetting(s["sync.missingThreshold"], 2, 1, 10)} />
                    </Field>
                    <SubmitButton variant="outline" className="w-full">
                      Хадгалах
                    </SubmitButton>
                  </ActionForm>
                </Card>
              </section>
            </div>

            <SectionTitle>Автоматжуулалт</SectionTitle>
            {!env.automationEnabled && <Alert className="mb-3">Сервер дээр TIMELY_AUTOMATION_ENABLED=true биш тул автомат сануулга ажиллахгүй. Тохиргоог урьдчилан хадгалж болно.</Alert>}
            <div className="grid gap-4 xl:grid-cols-2">
              {views.map((v) => (
                <AutomationCard
                  key={v.key}
                  rule={v}
                  save={saveAutomationRuleAction.bind(null, v.key)}
                  preview={v.attendance ? previewAutomationAction.bind(null, v.key) : null}
                  departments={departments}
                  people={automationPeople}
                />
              ))}
            </div>
          </>
        );
      }}
    </Page>
  );
}
