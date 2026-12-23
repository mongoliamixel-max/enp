// Normalised invoice view (never upstream HTML).
import Link from "next/link";
import { notFound } from "next/navigation";
import { adminPage, adminTitle } from "@/server/page-guards";
import { getSetting } from "@/server/settings";
import { btgtCan } from "@/server/btgt/permissions";
import { invoiceDetail } from "@/server/btgt/analytics";
import { isClassificationMode, MODE_LABELS } from "@/server/btgt/classify";
import { num } from "@/server/btgt/numbers";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { BASE, money, qty, SourceBadge } from "../../ui";

export const generateMetadata = adminTitle("Падаан");

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:justify-between sm:gap-6">
      <span className="text-[15px] text-muted-foreground">{label}</span>
      <span className="text-[15px] font-medium sm:text-right">{children}</span>
    </div>
  );
}

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ mode?: string }> }) {
  const me = await adminPage();
  if (!btgtCan(me, "btgt.view")) notFound();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const modeRaw = sp.mode ?? (await getSetting("btgt.classificationMode"));
  const mode = isClassificationMode(modeRaw) ? modeRaw : "AUTO";
  const d = await invoiceDetail(id.slice(0, 64), mode);
  if (!d) notFound();
  const o = d.order;
  const lineQty = o.items.reduce((a, i) => a + num(i.totalQty), 0);
  const lineSum = o.items.reduce((a, i) => a + num(i.lineTotal), 0);
  return (
    <>
      <PageHeader title={`Падаан ${o.invoiceNumber ?? ""}`.trim()} back={`${BASE}?tab=invoices`} subtitle={`${o.orderDate} · ${o.customer?.name ?? "Харилцагч тодорхойгүй"}`} />
      {o.detailStatus !== "DONE" && (
        <Alert variant={o.detailStatus === "FAILED" ? "error" : "warning"} className="mb-4">
          {o.detailStatus === "FAILED" ? "Падааны дэлгэрэнгүйг татаж чадаагүй." : "Падааны дэлгэрэнгүй хараахан татагдаагүй."} Бүтээгдэхүүний мөрүүд бүрэн биш.
        </Alert>
      )}
      {o.lastError && o.detailStatus === "DONE" && <Alert variant="warning" className="mb-4">Шалгалтын анхааруулга: {o.lastError}</Alert>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="divide-y divide-border px-4">
          <Row label="Падааны огноо">{o.invoiceAt ? formatDateTime(o.invoiceAt) : o.orderDate}</Row>
          <Row label="Харилцагч">
            {o.customer ? (
              <Link className="text-primary hover:underline" href={`${BASE}?tab=customers&customerId=${o.customer.id}`}>
                {o.customer.name}
              </Link>
            ) : (
              "—"
            )}
            {o.customer?.code ? ` (${o.customer.code})` : ""}
          </Row>
          {o.customer?.address && <Row label="Хаяг">{o.customer.address}</Row>}
          <Row label="Захиалга авсан ХТ">{o.orderTaker?.name ?? "—"}</Row>
          <Row label="Борлуулагч (хүргэлт)">{o.deliveryPerson?.name ?? "—"}</Row>
          <Row label="Төлбөрийн хэлбэр">{o.paymentMethod ?? "—"}</Row>
          <Row label="Төлөв">{o.status ?? "—"}</Row>
        </Card>
        <Card className="divide-y divide-border px-4">
          <Row label="Суваг">
            {d.channel} <SourceBadge source={d.source} />
          </Row>
          <Row label="Харилцагчийн суваг">{d.customerChannel ?? <Badge variant="outline">Ангилаагүй</Badge>}</Row>
          <Row label="ХТ-ийн суваг">{d.repChannel ?? <Badge variant="outline">Ангилаагүй</Badge>}</Row>
          <Row label="Ангиллын горим">{MODE_LABELS[mode]}</Row>
          <Row label="Ачилт">{o.shipment ? `${o.shipment.externalId}${o.shipment.branch ? ` · ${o.shipment.branch}` : ""}${o.shipment.locked ? " · түгжигдсэн" : ""}` : "—"}</Row>
          <Row label="Захиалгын дүн">{money(o.orderAmount == null ? null : num(o.orderAmount))}</Row>
          <Row label="Хүргэсэн дүн">{money(o.deliveredAmount == null ? null : num(o.deliveredAmount))}</Row>
          <Row label="Буцаалт">{money(o.returnAmount == null ? null : num(o.returnAmount))}</Row>
          <Row label="Падааны нийт төлөх дүн">{money(o.invoiceAmount == null ? null : num(o.invoiceAmount))}</Row>
        </Card>
      </div>
      <SectionTitle count={o.items.length}>Бүтээгдэхүүн</SectionTitle>
      <Table>
        <THead>
          <TR>
            <TH>№</TH>
            <TH>Код</TH>
            <TH>Бүтээгдэхүүн</TH>
            <TH className="text-right">Савлагаа</TH>
            <TH className="text-right">Хайрцаг</TH>
            <TH className="text-right">Задгай</TH>
            <TH className="text-right">Нийт тоо</TH>
            <TH className="text-right">Үнэ</TH>
            <TH className="text-right">Дүн</TH>
          </TR>
        </THead>
        <TBody>
          {o.items.map((i) => (
            <TR key={i.id}>
              <TD>{i.lineNo}</TD>
              <TD className="font-mono text-[13px]">{i.product.code}</TD>
              <TD>
                <Link className="text-primary hover:underline" href={`${BASE}?tab=products&productId=${i.productId}`}>
                  {i.product.name}
                </Link>
                {i.product.barcode && <span className="block text-[13px] text-muted-foreground">{i.product.barcode}</span>}
              </TD>
              <TD className="text-right tabular-nums">{qty(i.packageSize == null ? null : num(i.packageSize))}</TD>
              <TD className="text-right tabular-nums">{qty(i.boxQty == null ? null : num(i.boxQty))}</TD>
              <TD className="text-right tabular-nums">{qty(i.looseQty == null ? null : num(i.looseQty))}</TD>
              <TD className="text-right font-semibold tabular-nums">{qty(num(i.totalQty))}</TD>
              <TD className="text-right tabular-nums">{money(i.unitPrice == null ? null : num(i.unitPrice))}</TD>
              <TD className="text-right tabular-nums">{money(num(i.lineTotal))}</TD>
            </TR>
          ))}
          {o.items.length > 0 && (
            <TR className="font-semibold">
              <TD colSpan={6}>Нийт</TD>
              <TD className="text-right tabular-nums">{qty(lineQty)}</TD>
              <TD />
              <TD className="text-right tabular-nums">{money(lineSum)}</TD>
            </TR>
          )}
        </TBody>
      </Table>
    </>
  );
}
