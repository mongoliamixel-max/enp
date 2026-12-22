import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { getAllowlist, getSettings, NOTIFY_TEST_LIMIT } from "@/server/settings";
import { timelyEnv } from "@/server/env";
import { notificationsLive, timelyMode } from "@/server/timely/service";
import { EVENT_LABELS, type NotificationEvent } from "@/server/notifications/templates";
import {
  activateNotificationsAction,
  deactivateNotificationsAction,
  resumeQueueAction,
  retryAllFailedAction,
  retryNotificationAction,
  sendTestNotificationAction,
  setAllowlistAction,
  setTestModeAction,
} from "@/app/actions/admin";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Sheet } from "@/components/ui/sheet";
import { Field, Input, Select } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";
import { NOTIFICATION_STATUS_LABELS } from "@/lib/constants";

export const generateMetadata = adminTitle("Мэдэгдэл");

const STATUS_VARIANT: Record<string, BadgeVariant> = { SENT: "success", SIMULATED: "warning", FAILED: "destructive", QUEUED: "default", SENDING: "default", SKIPPED: "outline", CANCELLED: "outline" };

export default async function AdminNotificationsPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  await adminPage();
  const sp = await searchParams;
  const s = await getSettings();
  const env = timelyEnv();
  const mode = timelyMode();
  const live = await notificationsLive();
  const testMode = s["timely.notifyTestMode"] !== "false";
  const allow = await getAllowlist();
  const pausedUntil = s["timely.notifyPausedUntil"] && new Date(s["timely.notifyPausedUntil"]) > new Date() ? s["timely.notifyPausedUntil"] : "";
  let quota: { sends?: { limit: number; remaining: number }; resetsAt?: string; at?: string } | null = null;
  try {
    quota = s["timely.quota"] ? JSON.parse(s["timely.quota"]) : null;
  } catch {
    quota = null;
  }
  const linked = await prisma.employee.findMany({ where: { isActive: true, timelyEmployeeId: { not: null } }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true } });
  const where: Prisma.NotificationWhereInput = { channel: "TIMELY" };
  if (sp.s && NOTIFICATION_STATUS_LABELS[sp.s]) where.status = sp.s;
  const [history, failedRetryable, counts] = await Promise.all([
    prisma.notification.findMany({ where, include: { employee: { select: { fullName: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.notification.count({ where: { channel: "TIMELY", status: "FAILED", retryable: true } }),
    prisma.notification.groupBy({ by: ["status"], where: { channel: "TIMELY" }, _count: true }),
  ]);

  const modeBadge = live ? (testMode ? <Badge variant="warning">Жинхэнэ · туршилтын горим</Badge> : <Badge variant="success">Жинхэнэ · бүх ажилтан</Badge>) : <Badge variant="warning">Туршилт (илгээхгүй)</Badge>;

  return (
    <>
      <h1 className="mb-3 text-[22px] font-bold">Мэдэгдэл</h1>
      <Card className="space-y-3 p-4 text-[15px]">
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Төлөв</span>
          {modeBadge}
        </div>
        {!live && (
          <p className="text-muted-foreground">
            {mode === "mock"
              ? "Timely API түлхүүр тохируулаагүй тул мэдэгдлийг зөвхөн бүртгэж байна."
              : !env.notificationsEnabled
                ? "Сервер дээр TIMELY_NOTIFICATIONS_ENABLED=false байна. Мэдэгдлийг зөвхөн бүртгэж байна."
                : "Админ жинхэнэ мэдэгдлийг идэвхжүүлээгүй байна. Мэдэгдлийг зөвхөн бүртгэж байна."}
          </p>
        )}
        {quota?.sends && (
          <p>
            Өнөөдрийн үлдэгдэл квот: <b>{quota.sends.remaining}</b> / {quota.sends.limit}
            {quota.at && <span className="text-muted-foreground"> ({formatDateTime(quota.at)}-ны байдлаар)</span>}
          </p>
        )}
        <p className="text-sm text-muted-foreground">Timely хүлээн авсан нь ажилтан уншсан гэсэн үг биш. Нэг текстийг олон ажилтанд нэг хүсэлтээр илгээж квот хэмнэнэ.</p>
      </Card>

      {pausedUntil && (
        <Alert variant="warning" className="mt-3">
          Дараалал {formatDateTime(pausedUntil)} хүртэл түр зогссон ({s["timely.notifyPauseReason"] === "AUTH" ? "түлхүүр/эрхийн алдаа" : s["timely.notifyPauseReason"] === "QUOTA" ? "өдрийн квот дууссан" : "хязгаарт хүрсэн"}).
          <ActionForm action={resumeQueueAction} className="mt-2">
            <SubmitButton variant="outline" size="sm">
              Одоо үргэлжлүүлэх
            </SubmitButton>
          </ActionForm>
        </Alert>
      )}

      <div className="mt-3 space-y-2">
        {mode === "live" &&
          (s["timely.notificationsActivated"] === "true" ? (
            <ActionForm action={deactivateNotificationsAction}>
              <SubmitButton variant="outline" className="w-full">
                Жинхэнэ мэдэгдлийг зогсоох
              </SubmitButton>
            </ActionForm>
          ) : (
            <Sheet trigger="Жинхэнэ мэдэгдэл идэвхжүүлэх" triggerVariant="default" triggerClassName="w-full" title="Жинхэнэ мэдэгдэл идэвхжүүлэх" description="Эхлээд туршилтын горимд, сонгосон ажилтнуудад л илгээнэ.">
              <ActionForm action={activateNotificationsAction} className="space-y-3">
                <Field label="Баталгаажуулах: ИДЭВХЖҮҮЛЭХ гэж бичнэ үү" htmlFor="confirm-act">
                  <Input id="confirm-act" name="confirm" autoComplete="off" required />
                </Field>
                <SubmitButton className="w-full">Идэвхжүүлэх</SubmitButton>
              </ActionForm>
            </Sheet>
          ))}
        {live &&
          (testMode ? (
            <Sheet trigger="Бүх ажилтанд илгээж эхлэх" triggerClassName="w-full" title="Туршилтын горимыг унтраах уу?" description="Үүний дараа мэдэгдэл бүх идэвхтэй ажилтанд очно.">
              <ActionForm action={setTestModeAction} className="space-y-3">
                <input type="hidden" name="mode" value="off" />
                <Field label="Баталгаажуулах: БҮГД гэж бичнэ үү" htmlFor="confirm-all">
                  <Input id="confirm-all" name="confirm" autoComplete="off" required />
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
                Туршилтын горим руу буцах
              </SubmitButton>
            </ActionForm>
          ))}
      </div>

      <SectionTitle>Туршилтын жагсаалт</SectionTitle>
      <Card className="p-4">
        <p className="mb-2 text-sm text-muted-foreground">Туршилтын горимд жинхэнэ мэдэгдэл зөвхөн эдгээр ажилтанд очно (дээд тал нь {NOTIFY_TEST_LIMIT}).</p>
        {linked.length ? (
          <ActionForm action={setAllowlistAction} className="space-y-1">
            <div className="max-h-64 overflow-y-auto">
              {linked.map((e) => (
                <label key={e.id} className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input type="checkbox" name="allow" value={e.id} defaultChecked={allow.includes(e.id)} className="h-5 w-5 accent-[#772C7C]" /> {e.fullName}
                </label>
              ))}
            </div>
            <SubmitButton variant="outline" className="mt-2 w-full">
              Хадгалах
            </SubmitButton>
          </ActionForm>
        ) : (
          <p className="text-[15px] text-muted-foreground">Timely-тэй холбогдсон ажилтан алга. Эхлээд синк хийнэ үү.</p>
        )}
      </Card>

      <SectionTitle>Туршилтын мэдэгдэл</SectionTitle>
      <Card className="p-4">
        <ActionForm action={sendTestNotificationAction} className="space-y-3" showSuccessInline>
          <Select name="employeeId" required defaultValue="" aria-label="Хүлээн авагч">
            <option value="" disabled>
              Хүлээн авагч сонгох
            </option>
            {linked.map((e) => (
              <option key={e.id} value={e.id}>
                {e.fullName}
                {allow.includes(e.id) ? " ✓" : ""}
              </option>
            ))}
          </Select>
          <SubmitButton className="w-full" pendingText="Илгээж байна…">
            Туршилтын мэдэгдэл илгээх
          </SubmitButton>
        </ActionForm>
      </Card>

      <SectionTitle
        action={
          failedRetryable > 0 ? (
            <ActionForm action={retryAllFailedAction}>
              <SubmitButton variant="outline" size="sm">
                Алдаатайг дахин ({failedRetryable})
              </SubmitButton>
            </ActionForm>
          ) : undefined
        }
      >
        Түүх
      </SectionTitle>
      <div className="mb-3 flex gap-2 no-scrollbar overflow-x-auto pb-1">
        <Link href="/admin/notifications" className={`inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold whitespace-nowrap ${!sp.s ? "border-primary bg-primary-soft text-primary" : "border-border bg-white text-muted-foreground"}`}>
          Бүгд
        </Link>
        {counts.map((c) => (
          <Link
            key={c.status}
            href={`/admin/notifications?s=${c.status}`}
            className={`inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold whitespace-nowrap ${sp.s === c.status ? "border-primary bg-primary-soft text-primary" : "border-border bg-white text-muted-foreground"}`}
          >
            {NOTIFICATION_STATUS_LABELS[c.status] ?? c.status} {c._count}
          </Link>
        ))}
      </div>
      {history.length ? (
        <Card className="divide-y divide-border">
          {history.map((n) => (
            <div key={n.id} className="px-4 py-3 text-[15px]">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-semibold">{EVENT_LABELS[n.eventType as NotificationEvent] ?? n.eventType}</span>
                  <span className="block text-muted-foreground">{n.employee.fullName}</span>
                </span>
                <Badge variant={STATUS_VARIANT[n.status] ?? "default"}>{NOTIFICATION_STATUS_LABELS[n.status] ?? n.status}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {formatDateTime(n.createdAt)}
                {n.attempts > 0 && ` · ${n.attempts} оролдлого`}
                {n.httpStatus ? ` · HTTP ${n.httpStatus}` : ""}
              </p>
              {n.statusNote && <p className="mt-0.5 text-sm">{n.statusNote}</p>}
              {n.status === "FAILED" && n.retryable && (
                <ActionForm action={retryNotificationAction.bind(null, n.id)} className="mt-2">
                  <SubmitButton variant="outline" size="sm">
                    Дахин илгээх
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
          ))}
        </Card>
      ) : (
        <p className="text-[15px] text-muted-foreground">Мэдэгдэл алга.</p>
      )}
    </>
  );
}
