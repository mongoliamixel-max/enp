import { adminPage, adminTitle } from "@/server/page-guards";
import { pickerPeople } from "@/server/directory";
import { getSettings, intSetting } from "@/server/settings";
import { notificationsLive } from "@/server/timely/service";
import { sendNotificationAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { ubDayKey } from "@/lib/format";
import { NotificationForm } from "../notification-form";

export const generateMetadata = adminTitle("Мэдэгдэл илгээх");

export default async function NewNotificationPage() {
  const me = await adminPage();
  const [people, s, live] = await Promise.all([pickerPeople(me, "notify"), getSettings(), notificationsLive()]);
  return (
    <>
      <PageHeader title="Мэдэгдэл илгээх" back="/management/notifications" />
      {!live && (
        <Alert variant="warning" className="mb-4">
          Жинхэнэ мэдэгдэл идэвхжээгүй байна. Илгээсэн мэдэгдэл түүхэнд «Туршилт (илгээгээгүй)» гэж бүртгэгдэх бөгөөд утсанд очихгүй. Идэвхжүүлэх: Timely тохиргоо.
        </Alert>
      )}
      <NotificationForm
        action={sendNotificationAction}
        people={people}
        confirmAbove={intSetting(s["notify.confirmAbove"], 20, 1, 1000)}
        live={live}
        testMode={live && s["timely.notifyTestMode"] !== "false"}
        defaults={{ title: "", body: "", recipients: [], scheduled: false, repeat: "ONCE", date: ubDayKey(new Date()), time: "09:00", weekdays: [1, 2, 3, 4, 5] }}
      />
    </>
  );
}
