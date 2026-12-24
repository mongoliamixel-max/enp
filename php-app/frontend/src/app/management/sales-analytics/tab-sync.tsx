// "Дата шинэчлэх": create a sync job (returns at once), watch progress,
// cancel / retry, job history.
import Link from "next/link";
import { BASE } from "./ui";
import type { JobProgress } from "./types";
import { formatDateTime } from "@/lib/format";
import { btgtCancelSyncAction, btgtJobProgressAction, btgtRetrySyncAction, btgtStartSyncAction } from "@/app/actions/btgt";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { JobStatusBadge, SyncProgress } from "./sync-progress";

export type SyncJobRow = {
  id: string;
  mode: string;
  status: string;
  dateFrom: string;
  dateTo: string;
  shipmentsTotal: number;
  shipmentsDone: number;
  ordersFound: number;
  ordersDone: number;
  ordersFailed: number;
  createdAt: string;
  finishedAt: string | null;
};
export type SyncData = {
  conn: { status: string; lastSyncAt: string | null; syncedThrough: string | null } | null;
  progress: JobProgress | null;
  jobs: SyncJobRow[];
};

export function SyncTab({ canSync, today, data }: { canSync: boolean; today: string; data: SyncData }) {
  const { conn, progress, jobs } = data;

  return (
    <>
      {conn?.status !== "CONNECTED" && <Alert variant="warning" className="mb-4">BTGT холбогдоогүй байна. «Тохиргоо» хэсэгт «Холбох» дарсны дараа таталт ажиллана.</Alert>}

      <SectionTitle>Таталтын төлөв</SectionTitle>
      <Card className="p-3">
        {progress ? (
          <>
            <SyncProgress initial={progress} poll={btgtJobProgressAction} />
            <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-border pt-2 text-xs">
              <span className="text-muted-foreground">Сонгосон хугацааг дуустал автоматаар татна. Давхардсан падааныг шинэчилнэ.</span>
              <Link className="font-semibold text-primary hover:underline" href={`${BASE}?tab=invoices`}>Бүх падааныг харах →</Link>
              {canSync && <ActionForm className="ml-auto" action={btgtCancelSyncAction}>
                <input type="hidden" name="jobId" value={progress.id} />
                <SubmitButton variant="link" size="sm">Цуцлах</SubmitButton>
              </ActionForm>}
            </div>
          </>
        ) : (
          <p className="text-[15px] text-muted-foreground">
            Идэвхтэй таталт алга. Сүүлд амжилттай: {formatDateTime(conn?.lastSyncAt)}
            {conn?.syncedThrough ? ` (${conn.syncedThrough} хүртэл)` : ""}.
          </p>
        )}
      </Card>

      {canSync && !progress && (
        <>
          <SectionTitle>Түүхэн мэдээлэл нөхөж татах</SectionTitle>
          <Card className="p-3">
            <ActionForm action={btgtStartSyncAction} className="flex flex-wrap items-end gap-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Field label="Эхлэх огноо" htmlFor="sync-from">
                  <Input id="sync-from" name="from" type="date" max={today} required />
                </Field>
                <Field label="Дуусах огноо" htmlFor="sync-to">
                  <Input id="sync-to" name="to" type="date" defaultValue={today} max={today} required />
                </Field>
              </div>
              <SubmitButton size="sm">Нөхөж татах</SubmitButton>
              <p className="text-xs text-muted-foreground">Эхний огноогоо нэг удаа сонгоно. Сервер бүх өдрийг дарааллаар татна.</p>
            </ActionForm>
          </Card>
        </>
      )}

      <SectionTitle count={jobs.length}>Таталтын түүх</SectionTitle>
      {jobs.length === 0 ? (
        <p className="text-[15px] text-muted-foreground">Одоогоор таталт хийгээгүй.</p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Үүсгэсэн</TH>
              <TH>Хугацаа</TH>
              <TH>Төрөл</TH>
              <TH>Төлөв</TH>
              <TH className="text-right">Ачилт</TH>
              <TH className="text-right">Падаан</TH>
              <TH className="text-right">Алдаа</TH>
              <TH>Дууссан</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {jobs.map((j) => (
              <TR key={j.id}>
                <TD className="whitespace-nowrap">{formatDateTime(j.createdAt)}</TD>
                <TD className="whitespace-nowrap">
                  {j.dateFrom} — {j.dateTo}
                </TD>
                <TD>{j.mode === "AUTO" ? "Автомат" : "Гараар"}</TD>
                <TD>
                  <JobStatusBadge status={j.status} />
                </TD>
                <TD className="text-right tabular-nums">
                  {j.shipmentsDone}/{j.shipmentsTotal}
                </TD>
                <TD className="text-right tabular-nums">
                  {j.ordersDone}/{j.ordersFound}
                </TD>
                <TD className="text-right tabular-nums">{j.ordersFailed || ""}</TD>
                <TD className="whitespace-nowrap">{formatDateTime(j.finishedAt)}</TD>
                <TD>
                  {canSync && (j.status === "PARTIAL" || j.status === "FAILED") && !progress && (
                    <ActionForm action={btgtRetrySyncAction}>
                      <input type="hidden" name="jobId" value={j.id} />
                      <SubmitButton variant="link" size="sm">
                        Дахин оролдох
                      </SubmitButton>
                    </ActionForm>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}
