// "Тохиргоо": BTGT connection (credentials are server environment variables
// only — never shown), automatic sync schedule, sales channels and
// departments, representative and customer channel assignments.
import Link from "next/link";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { btgtEnv, maskUsername, missingConfig } from "@/server/btgt/config";
import { CLASSIFICATION_MODES, MODE_LABELS } from "@/server/btgt/classify";
import { ubDayKey, formatDateTime } from "@/lib/format";
import {
  btgtAssignCustomersAction,
  btgtAssignEmployeesAction,
  btgtConnectAction,
  btgtCreateChannelAction,
  btgtCreateDepartmentAction,
  btgtDeleteChannelAction,
  btgtDeleteCustomerAssignmentAction,
  btgtDeleteEmployeeAssignmentAction,
  btgtDisconnectAction,
  btgtMapEmployeeAction,
  btgtReconnectAction,
  btgtRenameChannelAction,
  btgtSaveSettingsAction,
  btgtTestAction,
  btgtToggleDepartmentAction,
} from "@/app/actions/btgt";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Field, Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, THead, TBody, TR, TH, TD, Pagination } from "@/components/ui/table";
import { BASE } from "./ui";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <span className="text-[15px] text-muted-foreground">{label}</span>
      <span className="text-[15px] font-medium sm:text-right">{children}</span>
    </div>
  );
}

const CONN: Record<string, { label: string; variant: "success" | "destructive" | "outline" }> = {
  CONNECTED: { label: "Холбогдсон", variant: "success" },
  ERROR: { label: "Алдаатай", variant: "destructive" },
  DISCONNECTED: { label: "Холбогдоогүй", variant: "outline" },
};

function PeriodFields({ prefix }: { prefix: string }) {
  const today = ubDayKey(new Date());
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Эхлэх огноо" htmlFor={`${prefix}-start`}>
        <Input id={`${prefix}-start`} name="startDate" type="date" defaultValue={`${today.slice(0, 8)}01`} required />
      </Field>
      <Field label="Дуусах огноо (заавал биш)" htmlFor={`${prefix}-end`} hint="Хоосон = одоо хүртэл">
        <Input id={`${prefix}-end`} name="endDate" type="date" />
      </Field>
    </div>
  );
}

export async function SettingsTab({ sp }: { sp: SP }) {
  const env = btgtEnv();
  const missing = missingConfig(env);
  const today = ubDayKey(new Date());
  const cq = one(sp.cq).trim().slice(0, 80);
  const cfilter = one(sp.cfilter) === "all" ? "all" : "unclassified";
  const cpage = Math.max(1, parseInt(one(sp.page) || "1", 10) || 1);
  const CPAGE = 50;

  const customerWhere: Prisma.BtgtCustomerWhereInput = {
    ...(cq ? { OR: [{ name: { contains: cq } }, { code: { contains: cq } }] } : {}),
    ...(cfilter === "unclassified" ? { assignments: { none: { startDate: { lte: today }, OR: [{ endDate: null }, { endDate: { gte: today } }] } } } : {}),
  };

  const [s, conn, channels, departments, reps, employees, customerCount, customers] = await Promise.all([
    getSettings(),
    prisma.btgtConnection.findUnique({ where: { id: "default" } }),
    prisma.btgtSalesChannel.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { _count: { select: { employeeAssignments: true, customerAssignments: true } } } }),
    prisma.btgtSalesDepartment.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { assignments: true } } } }),
    prisma.btgtEmployee.findMany({
      where: { ordersTaken: { some: {} } },
      orderBy: { name: "asc" },
      take: 500,
      include: {
        employee: { select: { id: true, fullName: true } },
        assignments: { include: { channel: { select: { name: true } }, department: { select: { name: true } } }, orderBy: { startDate: "desc" } },
        _count: { select: { ordersTaken: true } },
      },
    }),
    prisma.employee.findMany({ where: { isActive: true, isTestParticipant: false }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true, position: true } }),
    prisma.btgtCustomer.count({ where: customerWhere }),
    prisma.btgtCustomer.findMany({
      where: customerWhere,
      orderBy: { name: "asc" },
      skip: (cpage - 1) * CPAGE,
      take: CPAGE,
      include: { assignments: { include: { channel: { select: { name: true } } }, orderBy: { startDate: "desc" } }, _count: { select: { orders: true } } },
    }),
  ]);
  const st = CONN[conn?.status ?? "DISCONNECTED"] ?? CONN.DISCONNECTED;
  const current = <T extends { startDate: string; endDate: string | null }>(rows: T[]) => rows.find((a) => a.startDate <= today && (!a.endDate || a.endDate >= today));
  const unclassifiedReps = reps.filter((r) => !current(r.assignments.filter((a) => a.channelId))).length;
  const cBase = `${BASE}?tab=settings&cfilter=${cfilter}${cq ? `&cq=${encodeURIComponent(cq)}` : ""}`;

  return (
    <>
      {/* ------------------------------------------------ connection */}
      <SectionTitle>BTGT холболт</SectionTitle>
      <Card className="px-4">
        <div className="divide-y divide-border">
          <Row label="Төлөв">
            <Badge variant={st.variant}>{st.label}</Badge>
          </Row>
          <Row label="BTGT сервер">{env.baseUrl}</Row>
          <Row label="Нэвтрэх нэр">{env.username ? maskUsername(env.username) : <span className="text-destructive">Тохируулаагүй</span>}</Row>
          <Row label="Нууц үг">{env.password ? "Серверийн орчны хувьсагчид хадгалагдсан" : <span className="text-destructive">Тохируулаагүй</span>}</Row>
          <Row label="Нэвтрэх хуудас / талбар">{env.loginUrl ? `${env.loginUrl} · ${env.usernameField || "?"} / ${env.passwordField || "?"}` : <span className="text-destructive">BTGT_LOGIN_URL тохируулаагүй</span>}</Row>
          <Row label="Сесс хадгалах">{env.sessionKey.length >= 16 ? "Шифрлэгдсэн (AES-256-GCM)" : "Хадгалахгүй — таталт бүрт нэвтэрнэ"}</Row>
          <Row label="Сүүлд амжилттай нэвтэрсэн">{formatDateTime(conn?.lastLoginAt)}</Row>
          <Row label="Сүүлд шалгасан">{formatDateTime(conn?.lastCheckAt)}</Row>
          <Row label="Сүүлд амжилттай таталт">{formatDateTime(conn?.lastSyncAt)}{conn?.syncedThrough ? ` (${conn.syncedThrough} хүртэл)` : ""}</Row>
        </div>
      </Card>
      {missing.length > 0 && (
        <Alert variant="warning" className="mt-3">
          Серверийн орчны хувьсагч дутуу: {missing.join(", ")}. Нэвтрэх хаяг, талбарын нэрийг BTGT-ийн бодит нэвтрэх формоос баталгаажуулж тохируулна (таамаглахгүй). <code>npm run btgt:check</code> нь формын талбаруудын нэрийг харуулна.
        </Alert>
      )}
      {conn?.lastError && <Alert variant="error" className="mt-3">Сүүлийн алдаа: {conn.lastError}</Alert>}
      <div className="mt-3 flex flex-wrap gap-2">
        <ActionForm action={btgtTestAction}>
          <SubmitButton variant="outline" size="sm" pendingText="Шалгаж байна…">
            Холболт шалгах
          </SubmitButton>
        </ActionForm>
        {conn?.status !== "CONNECTED" ? (
          <ActionForm action={btgtConnectAction}>
            <SubmitButton size="sm" pendingText="Холбогдож байна…">
              Холбох
            </SubmitButton>
          </ActionForm>
        ) : (
          <ActionForm action={btgtReconnectAction}>
            <SubmitButton variant="outline" size="sm" pendingText="Холбогдож байна…">
              Дахин холбох
            </SubmitButton>
          </ActionForm>
        )}
        {conn?.status === "ERROR" && (
          <ActionForm action={btgtReconnectAction}>
            <SubmitButton variant="outline" size="sm">
              Дахин холбох
            </SubmitButton>
          </ActionForm>
        )}
        {conn && conn.status !== "DISCONNECTED" && (
          <ActionForm action={btgtDisconnectAction}>
            <SubmitButton variant="ghost" size="sm">
              Салгах
            </SubmitButton>
          </ActionForm>
        )}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">Зөвхөн унших эрхээр ачилт, падааны мэдээллийг татна. BTGT-ийн гүйлгээг хэзээ ч өөрчлөхгүй, түгжихгүй, устгахгүй. CAPTCHA/MFA-г тойрч гарахгүй.</p>

      {/* ------------------------------------------------ schedule */}
      <SectionTitle>Автомат таталт ба тайлангийн горим</SectionTitle>
      <Card className="p-4">
        <ActionForm action={btgtSaveSettingsAction} className="space-y-4">
          <Switch name="autoEnabled" defaultChecked={s["btgt.autoEnabled"] === "true"} label="Автомат шинэчлэл" description={env.syncEnabled ? "Cron ажиллах бүрт сүүлийн өдрүүдийг шинэчилнэ (хамгийн ихдээ 7 хоног). Түүхэн датаг автоматаар татахгүй." : "Серверт BTGT_SYNC_ENABLED=false тул асахгүй."} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Давтамж (минут)" htmlFor="btgt-interval" hint="15–1440">
              <Input id="btgt-interval" name="intervalMinutes" type="number" min={15} max={1440} defaultValue={s["btgt.intervalMinutes"]} />
            </Field>
            <Field label="Давхцуулж дахин унших өдөр" htmlFor="btgt-overlap" hint="0–7: засварласан падааныг барина">
              <Input id="btgt-overlap" name="overlapDays" type="number" min={0} max={7} defaultValue={s["btgt.overlapDays"]} />
            </Field>
            <Field label="Тайлангийн үндсэн горим" htmlFor="btgt-mode">
              <Select id="btgt-mode" name="classificationMode" defaultValue={s["btgt.classificationMode"]}>
                {CLASSIFICATION_MODES.map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <SubmitButton size="sm">Хадгалах</SubmitButton>
        </ActionForm>
      </Card>

      {/* ------------------------------------------------ channels & departments */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <SectionTitle
            count={channels.length}
            action={
              <Sheet trigger="Суваг нэмэх" triggerSize="sm" title="Борлуулалтын суваг нэмэх">
                <ActionForm action={btgtCreateChannelAction} className="space-y-3">
                  <Field label="Нэр" htmlFor="ch-name">
                    <Input id="ch-name" name="name" required maxLength={120} />
                  </Field>
                  <SubmitButton className="w-full">Нэмэх</SubmitButton>
                </ActionForm>
              </Sheet>
            }
          >
            Борлуулалтын суваг
          </SectionTitle>
          <Card className="divide-y divide-border">
            {channels.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span className="font-medium">
                  {c.name} {c.isSystem && <Badge variant="outline">Систем</Badge>}
                  <span className="ml-2 text-sm text-muted-foreground">
                    ХТ {c._count.employeeAssignments} · харилцагч {c._count.customerAssignments}
                  </span>
                </span>
                <span className="flex gap-1">
                  <Sheet trigger="Засах" triggerVariant="ghost" triggerSize="sm" title="Сувгийн нэр">
                    <ActionForm action={btgtRenameChannelAction} className="space-y-3">
                      <input type="hidden" name="id" value={c.id} />
                      <Field label="Нэр" htmlFor={`ch-${c.id}`}>
                        <Input id={`ch-${c.id}`} name="name" defaultValue={c.name} required maxLength={120} />
                      </Field>
                      <SubmitButton className="w-full">Хадгалах</SubmitButton>
                    </ActionForm>
                  </Sheet>
                  {!c.isSystem && c._count.employeeAssignments + c._count.customerAssignments === 0 && (
                    <ActionForm action={btgtDeleteChannelAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <SubmitButton variant="ghost" size="sm">
                        Устгах
                      </SubmitButton>
                    </ActionForm>
                  )}
                </span>
              </div>
            ))}
          </Card>
        </div>
        <div>
          <SectionTitle
            count={departments.length}
            action={
              <Sheet trigger="Хэлтэс нэмэх" triggerSize="sm" title="Борлуулалтын хэлтэс нэмэх">
                <ActionForm action={btgtCreateDepartmentAction} className="space-y-3">
                  <Field label="Нэр" htmlFor="dep-name">
                    <Input id="dep-name" name="name" required maxLength={120} />
                  </Field>
                  <SubmitButton className="w-full">Нэмэх</SubmitButton>
                </ActionForm>
              </Sheet>
            }
          >
            Борлуулалтын хэлтэс
          </SectionTitle>
          <Card className="divide-y divide-border">
            {departments.length === 0 && <p className="px-4 py-3 text-[15px] text-muted-foreground">Хэлтэс нэмээгүй байна.</p>}
            {departments.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 px-4 py-2">
                <span className="font-medium">
                  {d.name} {!d.isActive && <Badge variant="outline">Идэвхгүй</Badge>}
                  <span className="ml-2 text-sm text-muted-foreground">ХТ {d._count.assignments}</span>
                </span>
                <ActionForm action={btgtToggleDepartmentAction}>
                  <input type="hidden" name="id" value={d.id} />
                  <SubmitButton variant="ghost" size="sm">
                    {d.isActive ? "Идэвхгүй болгох" : "Идэвхжүүлэх"}
                  </SubmitButton>
                </ActionForm>
              </div>
            ))}
          </Card>
        </div>
      </div>

      {/* ------------------------------------------------ representatives */}
      <SectionTitle count={reps.length}>Худалдааны төлөөлөгч (захиалга авсан ХТ)</SectionTitle>
      {unclassifiedReps > 0 && <Alert variant="warning" className="mb-3">{unclassifiedReps} төлөөлөгч өнөөдрийн байдлаар сувагт хуваарилагдаагүй.</Alert>}
      {reps.length === 0 ? (
        <p className="text-[15px] text-muted-foreground">BTGT-ээс дата татсны дараа энд захиалга авсан ХТ-үүд гарна.</p>
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH className="w-10">
                  <span className="sr-only">Сонгох</span>
                </TH>
                <TH>BTGT нэр</TH>
                <TH>Суваг / хэлтэс (түүх)</TH>
                <TH>Дотоод ажилтан</TH>
                <TH className="text-right">Падаан</TH>
              </TR>
            </THead>
            <TBody>
              {reps.map((r) => (
                <TR key={r.id}>
                  <TD>
                    <input type="checkbox" name="btgtEmployeeId" value={r.id} form="bulk-reps" className="h-5 w-5" aria-label={`${r.name} сонгох`} />
                  </TD>
                  <TD className="font-medium">{r.name}</TD>
                  <TD>
                    {r.assignments.length === 0 && <Badge variant="outline">Ангилаагүй</Badge>}
                    <ul className="space-y-1">
                      {r.assignments.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                          <span>
                            {[a.channel?.name, a.department?.name].filter(Boolean).join(" · ") || "—"}{" "}
                            <span className="text-muted-foreground">
                              {a.startDate} — {a.endDate ?? "одоо"}
                            </span>
                          </span>
                          <DeleteAssignment id={a.id} kind="employee" />
                        </li>
                      ))}
                    </ul>
                  </TD>
                  <TD>
                    <Sheet trigger={r.employee ? r.employee.fullName : "Холбох"} triggerVariant="link" triggerSize="sm" title={`${r.name} — дотоод ажилтан`} description="Зөвхөн баталгаажсан тохиолдолд холбоно. BTGT-ийн нэр дотоод ажилтны дугаараас тусдаа хадгалагдана.">
                      <ActionForm action={btgtMapEmployeeAction} className="space-y-3">
                        <input type="hidden" name="btgtEmployeeId" value={r.id} />
                        <Field label="Ажилтан" htmlFor={`map-${r.id}`}>
                          <Select id={`map-${r.id}`} name="employeeId" defaultValue={r.employee?.id ?? ""}>
                            <option value="">— Холбоогүй —</option>
                            {employees.map((e) => (
                              <option key={e.id} value={e.id}>
                                {e.fullName}
                                {e.position ? ` (${e.position})` : ""}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <SubmitButton className="w-full">Хадгалах</SubmitButton>
                      </ActionForm>
                    </Sheet>
                  </TD>
                  <TD className="text-right tabular-nums">{r._count.ordersTaken}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <ActionForm action={btgtAssignEmployeesAction} id="bulk-reps">
          <Card className="mt-3 space-y-3 p-4">
            <p className="text-[15px] font-semibold">Сонгосон төлөөлөгчдийг хуваарилах</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Суваг" htmlFor="rep-channel">
                <Select id="rep-channel" name="channelId" defaultValue="">
                  <option value="">— Өөрчлөхгүй —</option>
                  {channels.filter((c) => !c.isSystem).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Хэлтэс" htmlFor="rep-dep">
                <Select id="rep-dep" name="departmentId" defaultValue="">
                  <option value="">— Сонгоогүй —</option>
                  {departments.filter((d) => d.isActive).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <PeriodFields prefix="rep" />
            <p className="text-sm text-muted-foreground">Шинэ хуваарилалт нь өмнөх нээлттэй хуваарилалтыг эхлэх өдрийн өмнөх өдрөөр хаана. Хуучин падаанууд тухайн үеийн хуваарилалтаараа үлдэнэ.</p>
            <SubmitButton size="sm">Хуваарилах</SubmitButton>
          </Card>
          </ActionForm>
        </>
      )}

      {/* ------------------------------------------------ customers */}
      <SectionTitle count={customerCount}>Харилцагчийн суваг</SectionTitle>
      <form action={BASE} method="get" className="mb-3 flex flex-wrap items-end gap-2" role="search">
        <input type="hidden" name="tab" value="settings" />
        <label className="min-w-0 flex-1 basis-60">
          <span className="mb-1 block text-sm font-semibold text-muted-foreground">Хайх</span>
          <Input name="cq" defaultValue={cq} placeholder="Нэр эсвэл код" className="min-h-11" />
        </label>
        <label>
          <span className="mb-1 block text-sm font-semibold text-muted-foreground">Харуулах</span>
          <Select name="cfilter" defaultValue={cfilter} className="min-h-11">
            <option value="unclassified">Ангилаагүй (өнөөдөр)</option>
            <option value="all">Бүгд</option>
          </Select>
        </label>
        <SubmitButton variant="outline" size="sm">
          Шүүх
        </SubmitButton>
      </form>
      {customers.length === 0 ? (
        <p className="text-[15px] text-muted-foreground">{cfilter === "unclassified" ? "Ангилаагүй харилцагч алга." : "Харилцагч алга."}</p>
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH className="w-10">
                  <span className="sr-only">Сонгох</span>
                </TH>
                <TH>Харилцагч</TH>
                <TH>Код</TH>
                <TH>Баталгаажсан суваг (түүх)</TH>
                <TH className="text-right">Падаан</TH>
              </TR>
            </THead>
            <TBody>
              {customers.map((c) => (
                <TR key={c.id}>
                  <TD>
                    <input type="checkbox" name="customerId" value={c.id} form="bulk-customers" className="h-5 w-5" aria-label={`${c.name} сонгох`} />
                  </TD>
                  <TD>
                    <Link className="font-medium text-primary hover:underline" href={`${BASE}?tab=customers&customerId=${c.id}`}>
                      {c.name}
                    </Link>
                    {c.address && <span className="block text-[13px] text-muted-foreground">{c.address}</span>}
                  </TD>
                  <TD className="font-mono text-[13px]">{c.code}</TD>
                  <TD>
                    {c.assignments.length === 0 && <Badge variant="outline">Ангилаагүй</Badge>}
                    <ul className="space-y-1">
                      {c.assignments.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                          <span>
                            {a.channel.name}{" "}
                            <span className="text-muted-foreground">
                              {a.startDate} — {a.endDate ?? "одоо"}
                            </span>
                          </span>
                          <DeleteAssignment id={a.id} kind="customer" />
                        </li>
                      ))}
                    </ul>
                  </TD>
                  <TD className="text-right tabular-nums">{c._count.orders}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={cpage} pages={Math.max(1, Math.ceil(customerCount / CPAGE))} total={customerCount} base={cBase} />
          <ActionForm action={btgtAssignCustomersAction} id="bulk-customers">
          <Card className="mt-3 space-y-3 p-4">
            <p className="text-[15px] font-semibold">Сонгосон харилцагчдыг сувагт хуваарилах</p>
            <Field label="Суваг" htmlFor="cus-channel">
              <Select id="cus-channel" name="channelId" defaultValue="" required>
                <option value="" disabled>
                  — Сонгох —
                </option>
                {channels.filter((ch) => !ch.isSystem).map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
              </Select>
            </Field>
            <PeriodFields prefix="cus" />
            <p className="text-sm text-muted-foreground">Харилцагчийн баталгаажсан суваг нь ХТ-ийн сувгаас давамгайлна. ХТ-ийн бүх харилцагчийг нэг сувагт автоматаар оруулахгүй.</p>
            <SubmitButton size="sm">Хуваарилах</SubmitButton>
          </Card>
          </ActionForm>
        </>
      )}
    </>
  );
}

/** Delete one assignment (its own small form; bulk checkboxes use form="..."). */
function DeleteAssignment({ id, kind }: { id: string; kind: "employee" | "customer" }) {
  return (
    <ActionForm action={kind === "employee" ? btgtDeleteEmployeeAssignmentAction : btgtDeleteCustomerAssignmentAction}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton variant="link" size="sm" className="min-h-8 px-1 text-[13px] text-destructive" pendingText="…">
        Устгах
      </SubmitButton>
    </ActionForm>
  );
}
