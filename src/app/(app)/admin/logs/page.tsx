import Link from "next/link";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { Card, SectionTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/format";

export const generateMetadata = adminTitle("Алдаа ба аудит");

// Technical monitoring for SYSTEM_ADMIN. Logs never contain secrets or raw API payloads.
export default async function LogsPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  await adminPage();
  const sp = await searchParams;
  const onlyErrors = sp.all !== "1";
  const since = new Date(Date.now() - 24 * 3600_000);
  const [logs, errors24h, auditRows] = await Promise.all([
    prisma.integrationLog.findMany({
      where: { integration: { in: ["TIMELY", "SYSTEM"] }, ...(onlyErrors ? { level: { in: ["ERROR", "WARN"] } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.integrationLog.count({ where: { integration: "TIMELY", level: "ERROR", createdAt: { gte: since } } }),
    prisma.auditLog.findMany({ include: { actor: { select: { fullName: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  return (
    <>
      <h1 className="mb-3 text-[22px] font-bold">Алдаа ба аудит</h1>
      <Card className="mb-2 p-4 text-[15px]">
        Сүүлийн 24 цагт Timely API алдаа: <b className={errors24h ? "text-destructive" : ""}>{errors24h}</b>
      </Card>
      <SectionTitle action={<Link href={onlyErrors ? "/admin/logs?all=1" : "/admin/logs"} className="inline-flex min-h-11 items-center text-[15px] font-semibold text-primary">{onlyErrors ? "Бүгдийг харах" : "Зөвхөн алдаа"}</Link>}>
        Timely API лог
      </SectionTitle>
      {logs.length ? (
        <Card className="divide-y divide-border">
          {logs.map((l) => (
            <div key={l.id} className="px-4 py-3 text-[15px]">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">{l.operation}</span>
                <Badge variant={l.level === "ERROR" ? "destructive" : l.level === "WARN" ? "warning" : "default"}>{l.level}</Badge>
              </div>
              <p className="mt-0.5 break-words">{l.message}</p>
              <p className="text-sm text-muted-foreground">
                {formatDateTime(l.createdAt)}
                {l.httpStatus ? ` · HTTP ${l.httpStatus}` : ""}
                {l.durationMs ? ` · ${l.durationMs} мс` : ""}
              </p>
            </div>
          ))}
        </Card>
      ) : (
        <p className="text-[15px] text-muted-foreground">Бичлэг алга.</p>
      )}

      <SectionTitle>Аудит (сүүлийн 50)</SectionTitle>
      <Card className="divide-y divide-border">
        {auditRows.map((a) => (
          <div key={a.id} className="px-4 py-2.5 text-[15px]">
            <span className="font-semibold">{a.action}</span>
            <span className="text-muted-foreground"> · {a.actor?.fullName ?? "Систем"}</span>
            <span className="block text-sm text-muted-foreground">{formatDateTime(a.createdAt)}</span>
          </div>
        ))}
      </Card>
    </>
  );
}
