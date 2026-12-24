// src/app/management/notifications/devices/page.tsx
// Registered Web Push devices. Endpoints and keys are NEVER shown.
import { useSearchParams } from "react-router";
import { adminRevokeDeviceAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { formatDateTime } from "@/lib/format";
import { CenterTabs } from "@/app/management/notifications/center-tabs";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

type Data = {
  total: number;
  page: number;
  pages: number;
  activeDevices: number;
  people: number;
  push: { enabled: boolean; configured: boolean };
  rows: { id: string; deviceLabel: string | null; isActive: boolean; createdAt: string; lastSeenAt: string | null; lastSuccessAt: string | null; failureCount: number; revokeReason: string | null; employee: { fullName: string; isActive: boolean } }[];
};

export default function DevicesPage() {
  useTitle("Төхөөрөмжийн бүртгэл");
  const [sp] = useSearchParams();
  const q = (sp.get("q") ?? "").trim().slice(0, 60);
  const st = sp.get("state") ?? "";
  const qs = new URLSearchParams(Object.entries({ q, state: st }).filter(([, v]) => v)).toString();
  const apiQs = new URLSearchParams(Object.entries({ q, state: st, page: sp.get("page") ?? "" }).filter(([, v]) => v)).toString();
  const state = useApi<Data>(`/api/management/notifications/devices${apiQs ? `?${apiQs}` : ""}`, { revive: false });
  return (
    <Page state={state}>
      {({ total, page, pages, activeDevices, people, push, rows }) => (
        <>
          <PageHeader title="Notification Center" subtitle={`${activeDevices} идэвхтэй төхөөрөмж · ${people} ажилтан Web Push хүлээн авах боломжтой`} />
          <CenterTabs active="devices" />
          {!push.enabled && <Alert variant="warning" className="mb-3">Web Push {push.configured ? "унтраалттай" : "тохируулаагүй"}. Төхөөрөмж бүртгэгдэж болно, илгээлт идэвхжмэгц ажиллана.</Alert>}
          <FilterBar
            action="/management/notifications/devices"
            active={[q, st].filter(Boolean).length}
            fields={[
              { type: "search", name: "q", label: "Ажилтан", value: q, placeholder: "Нэрээр" },
              { type: "select", name: "state", label: "Төлөв", value: st, options: [{ value: "", label: "Идэвхтэй" }, { value: "inactive", label: "Идэвхгүй" }, { value: "all", label: "Бүгд" }] },
            ]}
          />
          {rows.length ? (
            <Table>
              <THead>
                <TR><TH>Ажилтан</TH><TH>Төхөөрөмж</TH><TH>Бүртгэсэн</TH><TH>Сүүлд идэвхтэй</TH><TH>Сүүлд хүргэсэн</TH><TH>Төлөв</TH><TH><span className="sr-only">Үйлдэл</span></TH></TR>
              </THead>
              <TBody>
                {rows.map((d) => (
                  <TR key={d.id}>
                    <TD className="font-semibold">{d.employee.fullName}{!d.employee.isActive && <span className="block text-xs font-normal text-muted-foreground">хандалт хаагдсан</span>}</TD>
                    <TD>{d.deviceLabel ?? "—"}</TD>
                    <TD className="whitespace-nowrap">{formatDateTime(d.createdAt)}</TD>
                    <TD className="whitespace-nowrap">{formatDateTime(d.lastSeenAt)}</TD>
                    <TD className="whitespace-nowrap">{d.lastSuccessAt ? formatDateTime(d.lastSuccessAt) : "—"}{d.failureCount > 0 && <span className="block text-xs text-warning">{d.failureCount} алдаа</span>}</TD>
                    <TD><Badge variant={d.isActive ? "success" : "outline"}>{d.isActive ? "Идэвхтэй" : `Идэвхгүй${d.revokeReason ? ` (${d.revokeReason})` : ""}`}</Badge></TD>
                    <TD>
                      {d.isActive && (
                        <ActionForm action={adminRevokeDeviceAction.bind(null, d.id)}>
                          <SubmitButton size="sm" variant="ghost" className="text-destructive">Идэвхгүй болгох</SubmitButton>
                        </ActionForm>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ) : (
            <EmptyState title="Төхөөрөмж алга" text="Ажилтнууд «Бүртгэл → Мэдэгдэл идэвхжүүлэх»-ээр төхөөрөмжөө бүртгэнэ." />
          )}
          <Pagination page={page} pages={pages} total={total} base={`/management/notifications/devices${qs ? `?${qs}` : ""}`} />
        </>
      )}
    </Page>
  );
}
