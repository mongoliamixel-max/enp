import Link from "next/link";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { systemHealth } from "@/server/health";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { formatDateTime, ubDate, ubParts } from "@/lib/format";
import { OPEN_STATUSES } from "@/lib/constants";

export const generateMetadata = adminTitle("Ерөнхий удирдлага");

function Stat({ label, value, href }: { label: string; value: number | string; href: string }) {
  return (
    <Link href={href} className="rounded-[var(--radius-lg)] border border-border bg-white p-4 hover:border-primary/40">
      <p className="text-2xl font-bold">{value}</p>
      <p className="text-[15px] text-muted-foreground">{label}</p>
    </Link>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-[15px] text-muted-foreground">{label}</span>
      <span className="text-[15px] font-medium sm:text-right">{children}</span>
    </div>
  );
}

export default async function ManagementHome() {
  await adminPage();
  const now = new Date();
  const p = ubParts(now);
  const todayStart = ubDate(p.year, p.month, p.day);
  const [h, active, pending, openTasks, sentToday, failed, scheduled] = await Promise.all([
    systemHealth(now),
    prisma.employee.count({ where: { isActive: true, employmentStatus: "ACTIVE" } }),
    prisma.employee.count({ where: { isActive: true, passwordHash: null } }),
    prisma.taskAssignee.count({ where: { status: { in: [...OPEN_STATUSES] }, task: { status: "ACTIVE" } } }),
    prisma.notification.count({ where: { status: "SENT", sentAt: { gte: todayStart } } }),
    prisma.notification.count({ where: { status: "FAILED", createdAt: { gte: new Date(now.getTime() - 7 * 86400_000) } } }),
    prisma.scheduledNotification.count({ where: { status: "ACTIVE" } }),
  ]);
  const s = h.settings;
  return (
    <>
      <PageHeader title="Ерөнхий удирдлага" subtitle="Системийн ерөнхий төлөв" action={<LinkButton href="/management/notifications/new" size="sm"><Icon name="send" size={18} /> Мэдэгдэл илгээх</LinkButton>} />

      {h.alerts.length > 0 && (
        <div className="mb-5 space-y-2">
          {h.alerts.map((a) => (
            <Alert key={a.text} variant={a.level === "error" ? "error" : "warning"} className="flex flex-wrap items-center justify-between gap-2">
              <span>{a.text}</span>
              {a.href && (
                <Link href={a.href} className="font-semibold underline underline-offset-4">
                  Шалгах
                </Link>
              )}
            </Alert>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Идэвхтэй ажилтан" value={active} href="/management/employees" />
        <Stat label="Идэвхжүүлээгүй" value={pending} href="/management/employees?access=PENDING" />
        <Stat label="Нээлттэй ажил" value={openTasks} href="/management/tasks" />
        <Stat label="Өнөөдөр илгээсэн" value={sentToday} href="/management/notifications/history" />
        <Stat label="Амжилтгүй (7 хоног)" value={failed} href="/management/notifications/history?status=FAILED" />
        <Stat label="Товлосон мэдэгдэл" value={scheduled} href="/management/notifications" />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="divide-y divide-border px-4">
          <h2 className="py-3 text-[17px] font-bold">Timely</h2>
          <Row label="Горим">{h.mode === "live" ? <Badge variant="success">Жинхэнэ Timely</Badge> : <Badge variant="warning">Туршилт (MOCK)</Badge>}</Row>
          <Row label="Мэдэгдэл">
            {h.live ? h.testMode ? <Badge variant="warning">Идэвхтэй · туршилтын горим</Badge> : <Badge variant="success">Идэвхтэй</Badge> : <Badge>Зөвхөн бүртгэнэ (илгээхгүй)</Badge>}
          </Row>
          <Row label="Сүүлд амжилттай хүсэлт">{s["timely.lastApiSuccessAt"] ? formatDateTime(s["timely.lastApiSuccessAt"]) : "—"}</Row>
          <Row label="Ажилтны мэдээлэл шинэчилсэн">{s["timely.lastSyncAt"] ? formatDateTime(s["timely.lastSyncAt"]) : "—"}</Row>
          <Row label="Өнөөдрийн квот">{h.quota?.sends ? `${h.quota.sends.remaining} / ${h.quota.sends.limit}` : "Мэдээлэл алга"}</Row>
        </Card>
        <Card className="divide-y divide-border px-4">
          <h2 className="py-3 text-[17px] font-bold">Товлосон ажил (cron)</h2>
          <Row label="Сүүлд ажилласан">{h.lastRun ? `${formatDateTime(h.lastRun.startedAt)} (${h.cronAgeMin} мин өмнө)` : "Ажиллаагүй"}</Row>
          <Row label="Сүүлийн үр дүн">
            {h.lastRun ? <Badge variant={h.lastRun.status === "SUCCESS" ? "success" : h.lastRun.status === "RUNNING" ? "default" : "destructive"}>{h.lastRun.status === "SUCCESS" ? "Амжилттай" : h.lastRun.status === "RUNNING" ? "Явагдаж байна" : "Алдаатай"}</Badge> : "—"}
          </Row>
          <Row label="Сүүлд амжилттай">{h.lastOkRun ? formatDateTime(h.lastOkRun.startedAt) : "—"}</Row>
          <div className="py-3">
            <Link href="/management/settings#jobs" className="text-[15px] font-semibold text-primary">
              Дэлгэрэнгүй ба гараар ажиллуулах →
            </Link>
          </div>
        </Card>
      </div>
    </>
  );
}
