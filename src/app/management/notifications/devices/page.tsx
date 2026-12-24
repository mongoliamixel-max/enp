import type { Prisma } from "@prisma/client";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { pushConfig } from "@/server/push/webpush";
import { adminRevokeDeviceAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { FilterBar } from "@/components/filter-bar";
import { Table, THead, TBody, TR, TH, TD, Pagination, pageOf } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { formatDateTime } from "@/lib/format";
import { CenterTabs } from "../center-tabs";

export const generateMetadata = adminTitle("Төхөөрөмжийн бүртгэл");
const PAGE = 30;

// Registered Web Push devices. Endpoints and keys are NEVER shown.
export default async function DevicesPage({ searchParams }: { searchParams: Promise<{ q?: string; state?: string; page?: string }> }) {
  await adminPage();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 60);
  const where: Prisma.PushSubscriptionWhereInput = {
    ...(sp.state === "inactive" ? { isActive: false } : sp.state === "all" ? {} : { isActive: true }),
    ...(q ? { employee: { fullName: { contains: q } } } : {}),
  };
  const [total, activeDevices, people, push] = await Promise.all([
    prisma.pushSubscription.count({ where }),
    prisma.pushSubscription.count({ where: { isActive: true } }),
    prisma.pushSubscription.groupBy({ by: ["employeeId"], where: { isActive: true } }),
    Promise.resolve(pushConfig()),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const page = pageOf(sp.page, pages);
  const rows = await prisma.pushSubscription.findMany({
    where,
    orderBy: [{ isActive: "desc" }, { lastSeenAt: "desc" }],
    skip: (page - 1) * PAGE,
    take: PAGE,
    select: { id: true, deviceLabel: true, isActive: true, createdAt: true, lastSeenAt: true, lastSuccessAt: true, failureCount: true, revokeReason: true, employee: { select: { fullName: true, isActive: true } } },
  });
  const qs = new URLSearchParams(Object.entries({ q, state: sp.state ?? "" }).filter(([, v]) => v)).toString();
  return (
    <>
      <PageHeader title="Notification Center" subtitle={`${activeDevices} идэвхтэй төхөөрөмж · ${people.length} ажилтан Web Push хүлээн авах боломжтой`} />
      <CenterTabs active="devices" />
      {!push.enabled && <Alert variant="warning" className="mb-3">Web Push {push.configured ? "унтраалттай" : "тохируулаагүй"}. Төхөөрөмж бүртгэгдэж болно, илгээлт идэвхжмэгц ажиллана.</Alert>}
      <FilterBar
        action="/management/notifications/devices"
        active={[q, sp.state].filter(Boolean).length}
        fields={[
          { type: "search", name: "q", label: "Ажилтан", value: q, placeholder: "Нэрээр" },
          { type: "select", name: "state", label: "Төлөв", value: sp.state ?? "", options: [{ value: "", label: "Идэвхтэй" }, { value: "inactive", label: "Идэвхгүй" }, { value: "all", label: "Бүгд" }] },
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
  );
}
