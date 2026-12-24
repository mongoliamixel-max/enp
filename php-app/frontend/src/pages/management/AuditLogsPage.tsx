// src/app/management/audit-logs/page.tsx
import { useSearchParams } from "react-router";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Tabs } from "@/components/ui/tabs";
import { Table, THead, TBody, TR, TH, TD, Pagination } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/alert";
import { formatDateTime } from "@/lib/format";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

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

type SystemRow = { id: string; createdAt: string; level: string; integration: string; operation: string; httpStatus: number | null; message: string };
type AuditRow = { id: string; createdAt: string; action: string; entityType: string; actor: { fullName: string } | null };
type Data =
  | { tab: "system"; total: number; page: number; pages: number; rows: SystemRow[] }
  | { tab: "audit"; total: number; page: number; pages: number; rows: AuditRow[] };

export default function AuditLogsPage() {
  useTitle("Үйлдлийн түүх");
  const [sp] = useSearchParams();
  const get = (k: string) => sp.get(k) ?? "";
  const tab = get("tab") === "system" ? "system" : "audit";
  const apiQs = new URLSearchParams(Object.entries({ tab, action: get("action"), level: get("level"), from: get("from"), to: get("to"), page: get("page") }).filter(([, v]) => v)).toString();
  const state = useApi<Data>(`/api/management/audit-logs?${apiQs}`, { revive: false });

  return (
    <Page state={state}>
      {(d) => {
        if (d.tab === "system") {
          const qs = new URLSearchParams(Object.entries({ tab, level: get("level"), from: get("from"), to: get("to") }).filter(([, v]) => v)).toString();
          return (
            <>
              <PageHeader title="Үйлдлийн түүх" />
              <TabsBar active={tab} />
              <FilterBar
                action="/management/audit-logs"
                active={[get("level"), get("from"), get("to")].filter(Boolean).length}
                hidden={{ tab: "system" }}
                fields={[
                  { type: "select", name: "level", label: "Түвшин", value: get("level"), options: [{ value: "", label: "Бүгд" }, { value: "ERROR", label: "Алдаа" }, { value: "WARN", label: "Анхааруулга" }, { value: "INFO", label: "Мэдээлэл" }] },
                  { type: "date", name: "from", label: "Эхлэх огноо", value: get("from") },
                  { type: "date", name: "to", label: "Дуусах огноо", value: get("to") },
                ]}
              />
              {d.rows.length ? (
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
                    {d.rows.map((r) => (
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
              <Pagination page={d.page} pages={d.pages} total={d.total} base={`/management/audit-logs?${qs}`} />
            </>
          );
        }

        const qs = new URLSearchParams(Object.entries({ action: get("action"), from: get("from"), to: get("to") }).filter(([, v]) => v)).toString();
        return (
          <>
            <PageHeader title="Үйлдлийн түүх" subtitle="Хэн, хэзээ, юу өөрчилсөн (нууц мэдээлэл хадгалдаггүй)." />
            <TabsBar active={tab} />
            <FilterBar
              action="/management/audit-logs"
              active={[get("action"), get("from"), get("to")].filter(Boolean).length}
              fields={[
                { type: "search", name: "action", label: "Үйлдэл", value: get("action"), placeholder: "Жишээ: EMPLOYEE, LOGIN" },
                { type: "date", name: "from", label: "Эхлэх огноо", value: get("from") },
                { type: "date", name: "to", label: "Дуусах огноо", value: get("to") },
              ]}
            />
            {d.rows.length ? (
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
                  {d.rows.map((r) => (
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
            <Pagination page={d.page} pages={d.pages} total={d.total} base={`/management/audit-logs${qs ? `?${qs}` : ""}`} />
          </>
        );
      }}
    </Page>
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
