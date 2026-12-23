// "Дата шинэчлэх": create a sync job (returns at once), watch progress,
// cancel / retry, run one bounded batch manually, job history.
import { prisma } from "@/server/db";
import { btgtEnv } from "@/server/btgt/config";
import { jobProgress } from "@/server/btgt/sync";
import { ubDayKey, formatDateTime } from "@/lib/format";
import { btgtCancelSyncAction, btgtJobProgressAction, btgtRetrySyncAction, btgtRunBatchAction, btgtStartSyncAction } from "@/app/actions/btgt";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { JobStatusBadge, SyncProgress } from "./sync-progress";

export async function SyncTab({ canSync }: { canSync: boolean }) {
  const env = btgtEnv();
  const today = ubDayKey(new Date());
  const [conn, active, jobs] = await Promise.all([
    prisma.btgtConnection.findUnique({ where: { id: "default" } }),
    prisma.btgtSyncJob.findFirst({ where: { status: { in: ["PENDING", "RUNNING"] } }, orderBy: { createdAt: "asc" } }),
    prisma.btgtSyncJob.findMany({ orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const progress = active ? await jobProgress(active.id) : null;
  const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86400_000).toISOString().slice(0, 10);

  return (
    <>
      {!env.syncEnabled && <Alert variant="warning" className="mb-4">Серверт BTGT_SYNC_ENABLED=false байна: таталтын ажил үүсгэж болох ч BTGT-ээс юу ч татахгүй.</Alert>}
      {conn?.status !== "CONNECTED" && <Alert variant="warning" className="mb-4">BTGT холбогдоогүй байна. «Тохиргоо» хэсэгт «Холбох» дарсны дараа таталт ажиллана.</Alert>}

      <SectionTitle>Таталтын төлөв</SectionTitle>
      <Card className="p-4">
        {progress ? (
          <>
            <SyncProgress initial={progress} poll={btgtJobProgressAction} />
            {canSync && (
              <div className="mt-4 flex flex-wrap gap-2">
                <ActionForm action={btgtRunBatchAction}>
                  <SubmitButton variant="outline" size="sm" pendingText="Татаж байна…">
                    Нэг багц ажиллуулах ({env.batchSize} хүсэлт)
                  </SubmitButton>
                </ActionForm>
                <ActionForm action={btgtCancelSyncAction}>
                  <input type="hidden" name="jobId" value={progress.id} />
                  <SubmitButton variant="ghost" size="sm">
                    Цуцлах
                  </SubmitButton>
                </ActionForm>
              </div>
            )}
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
          <SectionTitle>Шинэ таталт</SectionTitle>
          <Card className="p-4">
            <ActionForm action={btgtStartSyncAction} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Эхлэх огноо" htmlFor="sync-from">
                  <Input id="sync-from" name="from" type="date" defaultValue={weekAgo} max={today} required />
                </Field>
                <Field label="Дуусах огноо" htmlFor="sync-to">
                  <Input id="sync-to" name="to" type="date" defaultValue={today} max={today} required />
                </Field>
              </div>
              <p className="text-sm text-muted-foreground">
                Ажил шууд үүсч, 7 хоногийн цонхоор хуваагдана. Татах ажлыг cron (<code>npm run jobs:run</code> эсвэл <code>npm run btgt:sync</code>) багцаар гүйцэтгэнэ — нэг хүсэлтэд
                мянга мянган хуудас татахгүй. Түүхэн датаг богино хугацаагаар хэсэгчлэн татахыг зөвлөе (нэг удаад 366 хоног хүртэл).
              </p>
              <SubmitButton>Таталт эхлүүлэх</SubmitButton>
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
