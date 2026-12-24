// src/app/management/notifications/new/page.tsx
import { composerTestPushAction, sendNotificationAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { NotificationForm, type Audience } from "@/app/management/notifications/notification-form";
import { CenterTabs } from "@/app/management/notifications/center-tabs";
import type { PickPerson } from "@/components/employee-picker";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

export type ComposerData = { people: PickPerson[]; audience: Audience; confirmAbove: number; live: boolean; testMode: boolean; today: string };

export default function NewNotificationPage() {
  useTitle("Мэдэгдэл илгээх");
  const state = useApi<ComposerData>("/api/management/notifications/new-form", { revive: false });
  return (
    <Page state={state}>
      {({ people, audience, confirmAbove, live, testMode, today }) => (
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
            confirmAbove={confirmAbove}
            live={live}
            testMode={testMode}
            defaults={{ title: "", body: "", recipients: [], scheduled: false, repeat: "ONCE", date: today, time: "09:00", weekdays: [1, 2, 3, 4, 5] }}
          />
        </>
      )}
    </Page>
  );
}
