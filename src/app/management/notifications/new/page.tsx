import { adminPage, adminTitle } from "@/server/page-guards";
import { composerAudience } from "@/server/notifications/schedules";
import { getSettings, intSetting } from "@/server/settings";
import { notificationsLive } from "@/server/timely/service";
import { composerTestPushAction, sendNotificationAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { ubDayKey } from "@/lib/format";
import { NotificationForm } from "../notification-form";
import { CenterTabs } from "../center-tabs";

export const generateMetadata = adminTitle("Мэдэгдэл илгээх");

export default async function NewNotificationPage() {
  const me = await adminPage();
  const [{ people, audience }, s, live] = await Promise.all([composerAudience(me), getSettings(), notificationsLive()]);
  return (
    <>
      <PageHeader title="Notification Center" subtitle="Timely, Web Push эсвэл хоёуланг нь ашиглан мэдэгдэл илгээх, товлох." />
      <CenterTabs active="compose" />
      {!live && (
        <Alert variant="warning" className="mb-4">
          Timely-ийн жинхэнэ илгээлт идэвхжээгүй байна. Timely сувгийн мэдэгдэл түүхэнд «Туршилт (илгээгээгүй)» гэж бүртгэгдэнэ. Идэвхжүүлэх: Timely тохиргоо. (Web Push үүнээс хамаарахгүй.)
        </Alert>
      )}
      <NotificationForm
        action={sendNotificationAction}
        people={people}
        audience={audience}
        testAction={composerTestPushAction}
        confirmAbove={intSetting(s["notify.confirmAbove"], 20, 1, 1000)}
        live={live}
        testMode={live && s["timely.notifyTestMode"] !== "false"}
        defaults={{ title: "", body: "", recipients: [], scheduled: false, repeat: "ONCE", date: ubDayKey(new Date()), time: "09:00", weekdays: [1, 2, 3, 4, 5] }}
      />
    </>
  );
}
