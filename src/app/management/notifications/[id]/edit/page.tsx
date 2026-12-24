import { notFound } from "next/navigation";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { composerAudience } from "@/server/notifications/schedules";
import { getSettings, intSetting } from "@/server/settings";
import { notificationsLive } from "@/server/timely/service";
import { composerTestPushAction, updateScheduleAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { NotificationForm, type NotificationDefaults } from "../../notification-form";
import { isChannel } from "@/lib/notify-links";
import { CenterTabs } from "../../center-tabs";

export const generateMetadata = adminTitle("Товлосон мэдэгдэл засах");

export default async function EditSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const me = await adminPage();
  const { id } = await params;
  const sch = await prisma.scheduledNotification.findUnique({ where: { id }, include: { recipients: { select: { employeeId: true } } } });
  if (!sch) notFound();
  const [{ people, audience }, s, live] = await Promise.all([composerAudience(me), getSettings(), notificationsLive()]);
  const editable = sch.status === "ACTIVE" || sch.status === "PAUSED";
  const kept = sch.recipients.map((r) => r.employeeId);
  const missing = kept.filter((x) => !people.some((p) => p.id === x)).length;
  return (
    <>
      <PageHeader title="Товлосон мэдэгдэл засах" back="/management/notifications" />
      <CenterTabs active="scheduled" />
      {!editable && <Alert variant="warning" className="mb-4">Энэ мэдэгдэл дууссан эсвэл цуцлагдсан тул засах боломжгүй.</Alert>}
      {missing > 0 && <Alert variant="warning" className="mb-4">{missing} хүлээн авагч одоо мэдэгдэл хүлээн авах боломжгүй болсон тул жагсаалтаас хасагдсан.</Alert>}
      {editable && (
        <NotificationForm
          action={updateScheduleAction.bind(null, sch.id)}
            people={people}
          audience={audience}
          testAction={composerTestPushAction}
          allowSendNow={false}
          submitLabel="Хадгалах"
          confirmAbove={intSetting(s["notify.confirmAbove"], 20, 1, 1000)}
          live={live}
          testMode={live && s["timely.notifyTestMode"] !== "false"}
          defaults={{
            title: sch.title,
            body: sch.body,
            recipients: kept,
            scheduled: true,
            repeat: (["DAILY", "WORKDAYS", "WEEKLY", "MONTHLY", "INTERVAL"].includes(sch.repeat) ? sch.repeat : "ONCE") as NotificationDefaults["repeat"],
            date: sch.startDate,
            time: sch.timeOfDay,
            weekdays: (sch.weekdays ?? "1,2,3,4,5").split(",").filter(Boolean).map(Number),
            channel: isChannel(sch.channel) ? sch.channel : "TIMELY",
            link: sch.link ?? "",
            category: sch.category ?? undefined,
            extraTimes: sch.extraTimes ?? "",
            monthDays: sch.monthDays ?? "",
            intervalMinutes: sch.intervalMinutes ? String(sch.intervalMinutes) : "",
            endDate: sch.endDate ?? "",
          }}
        />
      )}
    </>
  );
}
