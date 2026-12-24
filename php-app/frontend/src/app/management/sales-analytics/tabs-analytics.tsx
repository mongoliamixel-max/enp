// Analytics tabs (server components). All numbers come from SQL aggregations
// in src/server/btgt/analytics.ts; only one page of rows is rendered.
import Link from "next/link";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD, Pagination } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import {
  customerDrill,
  filterQuery,
  invoiceList,
  productDrill,
  productMatrix,
  salesByChannel,
  salesByCustomer,
  salesByRep,
  salesSummary,
  salesTrend,
  type CustomerSort,
  type ProductSort,
  type SalesFilters,
} from "@/server/btgt/analytics";
import { formatDateTime } from "@/lib/format";
import { BASE, BarList, Kpi, money, qty, SourceBadge, TrendBars } from "./ui";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const pageNum = (sp: SP) => Math.max(1, Math.min(10_000, parseInt(one(sp.page) || "1", 10) || 1));

export function ExportLink({ type, f, label, extra = {} }: { type: string; f: SalesFilters; label: string; extra?: Record<string, string> }) {
  return (
    <a
      href={`/api/management/sales-analytics/export?${filterQuery(f, { type, ...extra })}`}
      className="inline-flex min-h-10 md:min-h-8 items-center gap-2 rounded-[var(--radius-md)] border border-border bg-white px-4 text-sm font-semibold hover:bg-muted"
    >
      Excel: {label}
    </a>
  );
}

const link = (tab: string, f: SalesFilters, extra: Record<string, string | number | undefined> = {}) => `${BASE}?${filterQuery(f, { tab, ...extra })}`;

// ------------------------------------------------------------------ Ерөнхий тайлан

export async function OverviewTab({ f, sp, lastSync }: { f: SalesFilters; sp: SP; lastSync: { lastSyncAt: Date | null; active: boolean } }) {
  const unit = one(sp.unit) === "month" ? "month" : "day";
  const [s, trend, channels, products, customers, reps] = await Promise.all([salesSummary(f), salesTrend(f, unit), salesByChannel(f), productMatrix(f, 1, "amount", 10), salesByCustomer(f, 1, "amount", 10), salesByRep(f)]);
  if (!s.invoices)
    return <EmptyState title="Сонгосон хугацаанд борлуулалтын дата алга" text="«Дата шинэчлэх» хэсгээс BTGT-ээс татаж эсвэл хугацаагаа өөрчилнө үү." />;
  return (
    <>
      {(s.completeness < 100 || lastSync.active) && (
        <Alert variant="warning" className="mb-4">
          Дата бүрэн биш: падааны {s.completeness}% дэлгэрэнгүй татагдсан{s.failed ? `, ${s.failed} алдаатай` : ""}{lastSync.active ? ". Таталт явагдаж байна" : ""}. Бүтээгдэхүүний тоо, дүн одоогоор бүрэн биш.
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        <Kpi label="Нийт захиалгын дүн" value={money(s.orderAmount)} />
        <Kpi label="Хүргэлтийн дүн" value={money(s.deliveredAmount)} hint={s.returnAmount ? `Буцаалт ${money(s.returnAmount)}` : undefined} />
        <Kpi label="Цэвэр борлуулалт" value={s.netSales == null ? "Баталгаажаагүй" : money(s.netSales)} hint={s.netSales == null ? "Зарим падаанд хүргэлт/буцаалтын дүн алга" : "Хүргэлт − буцаалт"} tone={s.netSales == null ? "warning" : undefined} />
        <Kpi label="Нийт падаан" value={s.invoices.toLocaleString("en-US").replace(/,/g, " ")} />
        <Kpi label="Нийт харилцагч" value={String(s.customers)} />
        <Kpi label="Бүтээгдэхүүний төрөл" value={String(s.products)} />
        <Kpi label="Борлуулсан ширхэг" value={qty(s.qty)} />
        <Kpi label="Дата бүрэн байдал" value={`${s.completeness}%`} hint={`Сүүлд шинэчилсэн: ${formatDateTime(lastSync.lastSyncAt)}`} tone={s.completeness < 100 ? "warning" : undefined} />
      </div>

      <SectionTitle
        action={
          <Tabs
            label="Хугацааны нэгж"
            active={unit}
            items={[
              { key: "day", label: "Өдрөөр", href: link("overview", f, { unit: "day" }) },
              { key: "month", label: "Сараар", href: link("overview", f, { unit: "month" }) },
            ]}
          />
        }
      >
        Борлуулалтын явц (захиалгын дүн)
      </SectionTitle>
      <Card className="p-2.5">
        <TrendBars rows={trend.map((t) => ({ key: t.key, value: t.orderAmount }))} />
        <details className="mt-2 border-t border-border pt-2">
          <summary className="cursor-pointer text-sm font-semibold text-primary">
            {unit === "day" ? "Өдөр бүрийн дүн" : "Сар бүрийн дүн"} ({trend.length})
          </summary>
          <div className="mt-2 max-h-64 overflow-auto">
            <Table>
              <THead><TR>
                <TH>Хугацаа</TH><TH className="text-right">Падаан</TH>
                <TH className="text-right">Захиалга</TH><TH className="text-right">Хүргэлт</TH>
              </TR></THead>
              <TBody>
                {trend.slice().reverse().map(t => (
                  <TR key={t.key} className="tabular-nums">
                    <TD className="whitespace-nowrap">{unit === "day" && t.key !== "Огноогүй" ?
                      <Link prefetch={false} className="text-primary hover:underline" href={link("invoices", { ...f, from: t.key, to: t.key })}>{t.key}</Link> : t.key}</TD>
                    <TD className="text-right">{t.invoices}</TD>
                    <TD className="text-right">{money(t.orderAmount)}</TD>
                    <TD className="text-right">{money(t.deliveredAmount)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        </details>
      </Card>

      <div className="mt-2 grid gap-2 lg:grid-cols-2">
        <div>
          <SectionTitle>Сувгаар (падааны мөрийн дүн)</SectionTitle>
          <Card className="p-2.5">
            <BarList rows={channels.filter((c) => c.amount > 0).map((c) => ({ key: c.id, label: c.name, value: c.amount, href: link("channels", f) }))} />
          </Card>
        </div>
        <div>
          <SectionTitle>Худалдааны төлөөлөгчөөр (захиалгын дүн)</SectionTitle>
          <Card className="p-2.5">
            <BarList rows={reps.slice(0, 10).map((r) => ({ key: r.id ?? "none", label: r.name, value: r.orderAmount }))} />
          </Card>
        </div>
        <div>
          <SectionTitle>Шилдэг бүтээгдэхүүн</SectionTitle>
          <Card className="p-2.5">
            <BarList rows={products.rows.map((p) => ({ key: p.id, label: p.name, value: p.amount, href: link("products", f, { productId: p.id }) }))} />
          </Card>
        </div>
        <div>
          <SectionTitle>Шилдэг харилцагч</SectionTitle>
          <Card className="p-2.5">
            <BarList rows={customers.rows.map((c) => ({ key: c.id ?? c.name, label: c.name, value: c.amount, href: c.id ? link("customers", f, { customerId: c.id }) : undefined }))} />
          </Card>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <ExportLink type="summary" f={f} label="Ерөнхий тайлан" />
        <ExportLink type="details" f={f} label="Дэлгэрэнгүй дата" />
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Бүтээгдэхүүн

export async function ProductsTab({ f, sp }: { f: SalesFilters; sp: SP }) {
  const measure = one(sp.measure) === "amount" ? "amount" : "qty";
  if (f.productId) return <ProductDetail f={f} measure={measure} />;
  const sort = (["amount", "qty", "name", "customers"].includes(one(sp.sort)) ? one(sp.sort) : "amount") as ProductSort;
  const page = pageNum(sp);
  const m = await productMatrix(f, page, sort);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          label="Хэмжигдэхүүн"
          active={measure}
          items={[
            { key: "qty", label: "Ширхэг", href: link("products", f, { measure: "qty", sort }) },
            { key: "amount", label: "Дүн", href: link("products", f, { measure: "amount", sort }) },
          ]}
        />
        <div className="flex flex-wrap gap-2">
          <ExportLink type="products" f={f} label="Бүтээгдэхүүн" />
          <ExportLink type="matrix" f={f} label="Харилцагч × бүтээгдэхүүн" extra={{ measure }} />
        </div>
      </div>
      {m.rows.length === 0 ? (
        <EmptyState title="Бүтээгдэхүүний дата алга" />
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH>Код</TH>
                <TH>
                  <Link href={link("products", f, { measure, sort: "name" })}>Бүтээгдэхүүн</Link>
                </TH>
                {m.channels.map((c) => (
                  <TH key={c.id} className="text-right">
                    {c.name}
                  </TH>
                ))}
                <TH className="text-right">
                  <Link href={link("products", f, { measure, sort: measure === "qty" ? "qty" : "amount" })}>Нийт</Link>
                </TH>
                <TH className="text-right">
                  <Link href={link("products", f, { measure, sort: "customers" })}>Харилцагч</Link>
                </TH>
              </TR>
            </THead>
            <TBody>
              {m.rows.map((r) => (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap font-mono text-[13px]">{r.code}</TD>
                  <TD>
                    <Link href={link("products", f, { productId: r.id, measure })} className="font-medium text-primary hover:underline">
                      {r.name}
                    </Link>
                  </TD>
                  {m.channels.map((c) => (
                    <TD key={c.id} className="text-right tabular-nums">
                      {measure === "qty" ? qty(r.byChannel[c.id]?.qty) : money(r.byChannel[c.id]?.amount)}
                    </TD>
                  ))}
                  <TD className="text-right font-semibold tabular-nums">{measure === "qty" ? qty(r.qty) : money(r.amount)}</TD>
                  <TD className="text-right tabular-nums">{r.customers}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pages={m.pages} total={m.total} base={link("products", f, { measure, sort })} />
        </>
      )}
    </>
  );
}

async function ProductDetail({ f, measure }: { f: SalesFilters; measure: "qty" | "amount" }) {
  const d = await productDrill(f, f.productId);
  const back = link("products", { ...f, productId: "" }, { measure });
  if (!d) return <EmptyState title="Бүтээгдэхүүн олдсонгүй" action={<Link href={back}>Буцах</Link>} />;
  const v = (x: { qty: number; amount: number }) => (measure === "qty" ? qty(x.qty) : money(x.amount));
  return (
    <>
      <Link href={back} className="mb-2 inline-flex min-h-10 md:min-h-8 items-center text-sm font-semibold text-muted-foreground hover:underline">
        ← Бүх бүтээгдэхүүн
      </Link>
      <h2 className="text-lg font-bold">
        {d.product.name} <span className="font-mono text-[14px] text-muted-foreground">{d.product.code}</span>
      </h2>
      {d.product.barcode && <p className="text-sm text-muted-foreground">Баркод: {d.product.barcode}</p>}
      <div className="mt-4 grid gap-2 lg:grid-cols-2">
        <div>
          <SectionTitle>Сувгаар</SectionTitle>
          <Card className="p-2.5">
            <BarList rows={d.byChannel.filter((c) => c.qty > 0).map((c) => ({ key: c.id, label: c.name, value: measure === "qty" ? c.qty : c.amount }))} format={measure === "qty" ? qty : money} />
          </Card>
        </div>
        <div>
          <SectionTitle>Худалдааны төлөөлөгчөөр</SectionTitle>
          <Card className="p-2.5">
            <BarList rows={d.byRep.map((r) => ({ key: r.id ?? "none", label: r.name, value: measure === "qty" ? r.qty : r.amount }))} format={measure === "qty" ? qty : money} />
          </Card>
        </div>
      </div>
      <SectionTitle count={d.byCustomer.length}>Худалдан авсан дэлгүүрүүд</SectionTitle>
      <p className="mb-2 text-sm text-muted-foreground">Сонгосон хугацааны худалдан авалт. Энэ нь дэлгүүрийн одоогийн үлдэгдэл биш.</p>
      <Table>
        <THead>
          <TR>
            <TH>Дэлгүүр</TH>
            <TH>Код</TH>
            <TH className="text-right">Ширхэг</TH>
            <TH className="text-right">Дүн</TH>
            <TH className="text-right">Падаан</TH>
            <TH>Сүүлд</TH>
          </TR>
        </THead>
        <TBody>
          {d.byCustomer.map((c) => (
            <TR key={c.id ?? c.name}>
              <TD>{c.id ? <Link className="text-primary hover:underline" href={link("customers", { ...f, productId: "" }, { customerId: c.id })}>{c.name}</Link> : c.name}</TD>
              <TD className="font-mono text-[13px]">{c.code}</TD>
              <TD className="text-right tabular-nums">{qty(c.qty)}</TD>
              <TD className="text-right tabular-nums">{money(c.amount)}</TD>
              <TD className="text-right tabular-nums">{c.invoices}</TD>
              <TD className="whitespace-nowrap">{c.lastDate}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <SectionTitle>Сүүлийн падаанууд</SectionTitle>
      <Table>
        <THead>
          <TR>
            <TH>Огноо</TH>
            <TH>Падаан</TH>
            <TH>Харилцагч</TH>
            <TH className="text-right">Ширхэг</TH>
            <TH className="text-right">Үнэ</TH>
            <TH className="text-right">Дүн</TH>
          </TR>
        </THead>
        <TBody>
          {d.invoices.map((i, n) => (
            <TR key={`${i.id}-${n}`}>
              <TD className="whitespace-nowrap">{i.orderDate}</TD>
              <TD>
                <Link className="text-primary hover:underline" href={`${BASE}/invoices/${i.id}?mode=${f.mode}`}>
                  {i.invoiceNumber}
                </Link>
              </TD>
              <TD>{i.customer}</TD>
              <TD className="text-right tabular-nums">{qty(i.qty)}</TD>
              <TD className="text-right tabular-nums">{money(i.unitPrice)}</TD>
              <TD className="text-right tabular-nums">{v(i)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </>
  );
}

// ------------------------------------------------------------------ Сувгаар

export async function ChannelsTab({ f }: { f: SalesFilters }) {
  const rows = await salesByChannel(f);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  return (
    <>
      <div className="mb-3 flex justify-end">
        <ExportLink type="channels" f={f} label="Сувгийн тайлан" />
      </div>
      <Card className="mb-4 p-4">
        <BarList rows={rows.filter((r) => r.amount > 0).map((r) => ({ key: r.id, label: r.name, value: r.amount }))} />
      </Card>
      <Table>
        <THead>
          <TR>
            <TH>Суваг</TH>
            <TH className="text-right">Падаан</TH>
            <TH className="text-right">Харилцагч</TH>
            <TH className="text-right">Захиалгын дүн</TH>
            <TH className="text-right">Хүргэлтийн дүн</TH>
            <TH className="text-right">Ширхэг</TH>
            <TH className="text-right">Мөрийн дүн</TH>
            <TH className="text-right">Хувь</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.id}>
              <TD>
                <Link className="font-medium text-primary hover:underline" href={link("products", { ...f, channelId: r.id })}>
                  {r.name}
                </Link>
              </TD>
              <TD className="text-right tabular-nums">{r.invoices}</TD>
              <TD className="text-right tabular-nums">{r.customers}</TD>
              <TD className="text-right tabular-nums">{money(r.orderAmount)}</TD>
              <TD className="text-right tabular-nums">{money(r.deliveredAmount)}</TD>
              <TD className="text-right tabular-nums">{qty(r.qty)}</TD>
              <TD className="text-right tabular-nums">{money(r.amount)}</TD>
              <TD className="text-right tabular-nums">{total ? `${((r.amount / total) * 100).toFixed(1)}%` : "—"}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <p className="mt-2 text-sm text-muted-foreground">
        Ангилал: харилцагчийн баталгаажсан суваг → захиалга авсан ХТ-ийн суваг → «Ангилаагүй» (горимыг шүүлтүүрээс сонгоно). Нэрээр нь суваг таамаглахгүй.
      </p>
    </>
  );
}

// ------------------------------------------------------------------ Худалдааны төлөөлөгч

export async function RepsTab({ f }: { f: SalesFilters }) {
  const rows = await salesByRep(f);
  if (!rows.length) return <EmptyState title="Дата алга" />;
  return (
    <>
      <div className="mb-3 flex justify-end">
        <ExportLink type="reps" f={f} label="ХТ-ийн тайлан" />
      </div>
      <Table>
        <THead>
          <TR>
            <TH>Захиалга авсан ХТ</TH>
            <TH>Хэлтэс</TH>
            <TH>Суваг</TH>
            <TH className="text-right">Падаан</TH>
            <TH className="text-right">Харилцагч</TH>
            <TH className="text-right">Захиалгын дүн</TH>
            <TH className="text-right">Хүргэлтийн дүн</TH>
            <TH className="text-right">Ширхэг</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.id ?? "none"}>
              <TD>{r.id ? <Link className="font-medium text-primary hover:underline" href={link("invoices", { ...f, repId: r.id })}>{r.name}</Link> : r.name}</TD>
              <TD>{r.department ?? <span className="text-muted-foreground">—</span>}</TD>
              <TD>{r.channel ? r.channel : <Badge variant="outline">Ангилаагүй</Badge>}</TD>
              <TD className="text-right tabular-nums">{r.invoices}</TD>
              <TD className="text-right tabular-nums">{r.customers}</TD>
              <TD className="text-right tabular-nums">{money(r.orderAmount)}</TD>
              <TD className="text-right tabular-nums">{money(r.deliveredAmount)}</TD>
              <TD className="text-right tabular-nums">{qty(r.qty)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <p className="mt-2 text-sm text-muted-foreground">«Захиалга авсан ХТ» ба хүргэлтийн «Борлуулагч» тусдаа үүрэг: энэ хүснэгт захиалга авсан ХТ-ээр бүлэглэнэ. Суваг/хэлтэс нь өнөөдөр хүчинтэй хуваарилалт.</p>
    </>
  );
}

// ------------------------------------------------------------------ Харилцагч

export async function CustomersTab({ f, sp }: { f: SalesFilters; sp: SP }) {
  if (f.customerId) return <CustomerDetail f={f} />;
  const sort = (["amount", "qty", "name", "invoices"].includes(one(sp.sort)) ? one(sp.sort) : "amount") as CustomerSort;
  const page = pageNum(sp);
  const r = await salesByCustomer(f, page, sort);
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <ExportLink type="customers" f={f} label="Харилцагчийн тайлан" />
        <ExportLink type="matrix" f={f} label="Харилцагч × бүтээгдэхүүн" />
      </div>
      {r.rows.length === 0 ? (
        <EmptyState title="Дата алга" />
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH>
                  <Link href={link("customers", f, { sort: "name" })}>Харилцагч</Link>
                </TH>
                <TH>Код</TH>
                <TH>Суваг</TH>
                <TH className="text-right">
                  <Link href={link("customers", f, { sort: "invoices" })}>Падаан</Link>
                </TH>
                <TH className="text-right">Төрөл</TH>
                <TH className="text-right">
                  <Link href={link("customers", f, { sort: "qty" })}>Ширхэг</Link>
                </TH>
                <TH className="text-right">
                  <Link href={link("customers", f, { sort: "amount" })}>Дүн</Link>
                </TH>
                <TH>Сүүлд</TH>
              </TR>
            </THead>
            <TBody>
              {r.rows.map((c) => (
                <TR key={c.id ?? c.name}>
                  <TD>
                    {c.id ? (
                      <Link className="font-medium text-primary hover:underline" href={link("customers", f, { customerId: c.id })}>
                        {c.name}
                      </Link>
                    ) : (
                      c.name
                    )}
                    {c.address && <span className="block text-[13px] text-muted-foreground">{c.address}</span>}
                  </TD>
                  <TD className="font-mono text-[13px]">{c.code}</TD>
                  <TD>
                    <span className="mr-1">{c.channel}</span>
                    <SourceBadge source={c.source} />
                  </TD>
                  <TD className="text-right tabular-nums">{c.invoices}</TD>
                  <TD className="text-right tabular-nums">{c.products}</TD>
                  <TD className="text-right tabular-nums">{qty(c.qty)}</TD>
                  <TD className="text-right tabular-nums">{money(c.amount)}</TD>
                  <TD className="whitespace-nowrap">{c.lastDate}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pages={r.pages} total={r.total} base={link("customers", f, { sort })} />
        </>
      )}
    </>
  );
}

async function CustomerDetail({ f }: { f: SalesFilters }) {
  const d = await customerDrill(f, f.customerId);
  const back = link("customers", { ...f, customerId: "" });
  if (!d) return <EmptyState title="Харилцагч олдсонгүй" action={<Link href={back}>Буцах</Link>} />;
  return (
    <>
      <Link href={back} className="mb-2 inline-flex min-h-10 md:min-h-8 items-center text-sm font-semibold text-muted-foreground hover:underline">
        ← Бүх харилцагч
      </Link>
      <h2 className="text-lg font-bold">{d.customer.name}</h2>
      <p className="text-sm text-muted-foreground">
        {[d.customer.code && `Код: ${d.customer.code}`, d.customer.address].filter(Boolean).join(" · ")}
      </p>
      <p className="mt-1 text-sm">
        Баталгаажсан суваг:{" "}
        {d.customer.assignments.length ? d.customer.assignments.map((a) => `${a.channel.name} (${a.startDate} — ${a.endDate ?? "одоо"})`).join(", ") : <Badge variant="outline">Ангилаагүй</Badge>}
      </p>
      <SectionTitle count={d.products.length}>Худалдан авсан бүтээгдэхүүн</SectionTitle>
      <p className="mb-2 text-sm text-muted-foreground">Сонгосон хугацааны худалдан авалт — дэлгүүрийн одоогийн үлдэгдэл биш.</p>
      <Table>
        <THead>
          <TR>
            <TH>Код</TH>
            <TH>Бүтээгдэхүүн</TH>
            <TH className="text-right">Ширхэг</TH>
            <TH className="text-right">Дүн</TH>
            <TH className="text-right">Падаан</TH>
            <TH>Сүүлд</TH>
          </TR>
        </THead>
        <TBody>
          {d.products.map((p) => (
            <TR key={p.id}>
              <TD className="font-mono text-[13px]">{p.code}</TD>
              <TD>
                <Link className="text-primary hover:underline" href={link("products", { ...f, customerId: "" }, { productId: p.id })}>
                  {p.name}
                </Link>
              </TD>
              <TD className="text-right tabular-nums">{qty(p.qty)}</TD>
              <TD className="text-right tabular-nums">{money(p.amount)}</TD>
              <TD className="text-right tabular-nums">{p.invoices}</TD>
              <TD className="whitespace-nowrap">{p.lastDate}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <SectionTitle count={d.invoices.total}>Падаанууд</SectionTitle>
      <InvoiceTable rows={d.invoices.rows} mode={f.mode} />
    </>
  );
}

// ------------------------------------------------------------------ Падаан

type InvoiceRow = Awaited<ReturnType<typeof invoiceList>>["rows"][number];

function DetailBadge({ status }: { status: string }) {
  if (status === "DONE") return null;
  return <Badge variant={status === "FAILED" ? "destructive" : "warning"}>{status === "FAILED" ? "Алдаатай" : "Дэлгэрэнгүй татаагүй"}</Badge>;
}

function InvoiceTable({ rows, mode }: { rows: InvoiceRow[]; mode: string }) {
  if (!rows.length) return <EmptyState title="Падаан алга" />;
  return (
    <Table>
      <THead>
        <TR>
          <TH>Огноо</TH>
          <TH>Падаан</TH>
          <TH>Харилцагч</TH>
          <TH>Захиалга авсан ХТ</TH>
          <TH>Борлуулагч</TH>
          <TH>Суваг</TH>
          <TH className="text-right">Захиалга</TH>
          <TH className="text-right">Хүргэсэн</TH>
          <TH className="text-right">Буцаалт</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.id}>
            <TD className="whitespace-nowrap">{r.orderDate}</TD>
            <TD>
              <Link className="font-medium text-primary hover:underline" href={`${BASE}/invoices/${r.id}?mode=${mode}`}>
                {r.invoiceNumber}
              </Link>{" "}
              <DetailBadge status={r.detailStatus} />
            </TD>
            <TD>
              {r.customer}
              {r.paymentMethod && <span className="block text-[13px] text-muted-foreground">{r.paymentMethod}{r.status ? ` · ${r.status}` : ""}</span>}
            </TD>
            <TD>{r.orderTaker}</TD>
            <TD>{r.deliveryPerson}</TD>
            <TD className="whitespace-nowrap">
              {r.channel} <SourceBadge source={r.source} />
            </TD>
            <TD className="text-right tabular-nums">{money(r.orderAmount)}</TD>
            <TD className="text-right tabular-nums">{money(r.deliveredAmount)}</TD>
            <TD className="text-right tabular-nums">{money(r.returnAmount)}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

export async function InvoicesTab({ f, sp }: { f: SalesFilters; sp: SP }) {
  const page = pageNum(sp);
  const r = await invoiceList(f, page);
  return (
    <>
      <div className="mb-3 flex justify-end">
        <ExportLink type="invoices" f={f} label="Падааны жагсаалт" />
      </div>
      <InvoiceTable rows={r.rows} mode={f.mode} />
      <Pagination page={page} pages={r.pages} total={r.total} base={link("invoices", f)} />
    </>
  );
}
