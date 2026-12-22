import type { Prisma } from "@prisma/client";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Tabs } from "@/components/ui/tabs";
import { Table, THead, TBody, TR, TH, TD, Pagination, pageOf } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/alert";
import { formatDateTime, parseInputDateTime } from "@/lib/format";

export const generateMetadata = adminTitle("Үйлдлийн түүх");
const PAGE_SIZE = 40;
type SP = { tab?: string; action?: string; from?: string; to?: string; level?: string; page?: string };

const ENTITY_LABELS: Record<string, string> = {
  EMPLOYEE: "Ажилтан",
  TASK: "Даалгавар",
  TASK_ASSIGNEE: "Ажлын оноолт",
  REQUEST: "Хүсэлт",
  SETTINGS: "Тохиргоо",
  INTEGRATION: "Timely",
  AUTOMATION: "Автоматжуулалт",
  SCHEDULE: "Товлосон мэдэгдэл",
  NOTIFICATION: "Мэдэгдэл",
  NOTIFICATION_BATCH: "Мэдэгдэл",
  SYNC_RUN: "Синк",
  JOB_RUN: "Товлосон ажил",
  ROLE: "Эрх",
  PAGE: "Хуудас",
  DEPARTMENT: "Хэлтэс",
};

export default async function AuditLogsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await adminPage();
  const sp = await searchParams;
  const tab = sp.tab === "system" ? "system" : "audit";
  const from = sp.from ? parseInputDateTime(`${sp.from}T00:00`) : null;
  const to = sp.to ? parseInputDateTime(`${sp.to}T23:59`) : null;
  const range = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;

  if (tab === "system") {
    const where: Prisma.IntegrationLogWhereInput = { ...(range ? { createdAt: range } : {}), ...(sp.level ? { level: sp.level } : {}) };
    const total = await prisma.integrationLog.count({ where });
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = pageOf(sp.page, pages);
    const rows = await prisma.integrationLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
    const qs = new URLSearchParams(Object.entries({ tab, level: sp.level ?? "", from: sp.from ?? "", to: sp.to ?? "" }).filter(([, v]) => v)).toString();
    return (
      <>
        <PageHeader title="Үйлдлийн түүх" />
        <TabsBar active={tab} />
        <FilterBar
          action="/management/audit-logs"
          active={[sp.level, sp.from, sp.to].filter(Boolean).length}
          fields={[
            { type: "select", name: "level", label: "Түвшин", value: sp.level ?? "", options: [{ value: "", label: "Бүгд" }, { value: "ERROR", label: "Алдаа" }, { value: "WARN", label: "Анхааруулга" }, { value: "INFO", label: "Мэдээлэл" }] },
            { type: "date", name: "from", label: "Эхлэх огноо", value: sp.from ?? "" },
            { type: "date", name: "to", label: "Дуусах огноо", value: sp.to ?? "" },
          ]}
        />
        <input type="hidden" name="tab" value="system" />
        {rows.length ? (
          <Table>
            <THead>
              <TR>
                <TH>Огноо</TH>
                <TH>Түвшин</TH>
                <TH>Үйлдэл</TH>
                <TH>Тайлбар</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap">{formatDateTime(r.createdAt)}</TD>
                  <TD>
                    <Badge variant={r.level === "ERROR" ? "destructive" : r.level === "WARN" ? "warning" : "default"}>{r.level === "ERROR" ? "Алдаа" : r.level === "WARN" ? "Анхааруулга" : "Мэдээлэл"}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap">
                    {r.integration} · {r.operation}
                    {r.httpStatus ? ` · HTTP ${r.httpStatus}` : ""}
                  </TD>
                  <TD className="max-w-md break-words">{r.message}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <EmptyState title="Бичлэг алга" />
        )}
        <Pagination page={page} pages={pages} total={total} base={`/management/audit-logs?${qs}`} />
      </>
    );
  }

  const where: Prisma.AuditLogWhereInput = { ...(range ? { createdAt: range } : {}), ...(sp.action ? { action: { contains: sp.action.slice(0, 40) } } : {}) };
  const total = await prisma.auditLog.count({ where });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = pageOf(sp.page, pages);
  const rows = await prisma.auditLog.findMany({ where, include: { actor: { select: { fullName: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
  const qs = new URLSearchParams(Object.entries({ action: sp.action ?? "", from: sp.from ?? "", to: sp.to ?? "" }).filter(([, v]) => v)).toString();
  return (
    <>
      <PageHeader title="Үйлдлийн түүх" subtitle="Хэн, хэзээ, юу өөрчилсөн (нууц мэдээлэл хадгалдаггүй)." />
      <TabsBar active={tab} />
      <FilterBar
        action="/management/audit-logs"
        active={[sp.action, sp.from, sp.to].filter(Boolean).length}
        fields={[
          { type: "search", name: "action", label: "Үйлдэл", value: sp.action ?? "", placeholder: "Жишээ: EMPLOYEE, LOGIN" },
          { type: "date", name: "from", label: "Эхлэх огноо", value: sp.from ?? "" },
          { type: "date", name: "to", label: "Дуусах огноо", value: sp.to ?? "" },
        ]}
      />
      {rows.length ? (
        <Table>
          <THead>
            <TR>
              <TH>Огноо</TH>
              <TH>Хэн</TH>
              <TH>Үйлдэл</TH>
              <TH>Юунд</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id}>
                <TD className="whitespace-nowrap">{formatDateTime(r.createdAt)}</TD>
                <TD>{r.actor?.fullName ?? "Систем"}</TD>
                <TD className="font-mono text-sm">{r.action}</TD>
                <TD>{ENTITY_LABELS[r.entityType] ?? r.entityType}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      ) : (
        <EmptyState title="Бичлэг алга" />
      )}
      <Pagination page={page} pages={pages} total={total} base={`/management/audit-logs${qs ? `?${qs}` : ""}`} />
    </>
  );
}

function TabsBar({ active }: { active: string }) {
  return (
    <Tabs
      label="Түүхийн төрөл"
      active={active}
      items={[
        { key: "audit", label: "Хэрэглэгчийн үйлдэл", href: "/management/audit-logs" },
        { key: "system", label: "Системийн бүртгэл", href: "/management/audit-logs?tab=system" },
      ]}
    />
  );
}
