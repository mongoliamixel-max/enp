// src/app/management/notifications/[id]/edit/page.tsx
import { useParams } from "react-router";
import { composerTestPushAction, updateScheduleAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { NotificationForm, type NotificationDefaults } from "@/app/management/notifications/notification-form";
import { isChannel } from "@/lib/notify-links";
import { CenterTabs } from "@/app/management/notifications/center-tabs";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";
import type { ComposerData } from "./NewPage";

type Data = ComposerData & {
  schedule: {
    id: string;
    title: string;
    body: string;
    status: string;
    repeat: string;
    startDate: string;
    timeOfDay: string;
    weekdays: string | null;
    channel: string;
    link: string | null;
    category: string | null;
    extraTimes: string | null;
    monthDays: string | null;
    intervalMinutes: number | null;
    endDate: string | null;
  };
  kept: string[];
  missing: number;
};

export default function EditSchedulePage() {
  useTitle("Товлосон мэдэгдэл засах");
  const { id = "" } = useParams();
  const state = useApi<Data>(`/api/management/notifications/schedules/${encodeURIComponent(id)}`, { revive: false });
  return (
    <Page state={state}>
      {({ schedule: sch, kept, missing, people, audience, confirmAbove, live, testMode }) => {
        const editable = sch.status === "ACTIVE" || sch.status === "PAUSED";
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
                confirmAbove={confirmAbove}
                live={live}
                testMode={testMode}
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
      }}
    </Page>
  );
}
