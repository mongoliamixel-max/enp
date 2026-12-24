// src/app/management/sales-analytics/page.tsx
import Link from "next/link";
import { useSearchParams } from "react-router";
import { LiveOrders } from "@/app/management/sales-analytics/live-orders";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/ui/tabs";
import { FilterBar, type FilterField } from "@/components/filter-bar";
import { ChannelsTab, CustomersTab, InvoicesTab, OverviewTab, ProductsTab, RepsTab } from "@/app/management/sales-analytics/tabs-analytics";
import { SyncTab, type SyncData } from "@/app/management/sales-analytics/tab-sync";
import { SettingsTab, type SettingsData } from "@/app/management/sales-analytics/tab-settings";
import { BASE } from "@/app/management/sales-analytics/ui";
import { activeFilterCount, filterQuery, type SalesFilters } from "@/app/management/sales-analytics/filters";
import type * as T from "@/app/management/sales-analytics/analytics-types";
import { useApi } from "@/api/use-api";
import { Loading, NotFound, Page, useTitle } from "@/pages/page-kit";

const TABS = [
  { key: "overview", label: "Ерөнхий тайлан" },
  { key: "live", label: "GPS захиалга" },
  { key: "products", label: "Бүтээгдэхүүн" },
  { key: "channels", label: "Сувгаар" },
  { key: "reps", label: "Худалдааны төлөөлөгч" },
  { key: "customers", label: "Харилцагч" },
  { key: "invoices", label: "Падаан" },
  { key: "sync", label: "Дата шинэчлэх" },
  { key: "settings", label: "Тохиргоо" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const ANALYTICS: TabKey[] = ["overview", "products", "channels", "reps", "customers", "invoices"];

function Filters({ f, tab, o, modes }: { f: SalesFilters; tab: TabKey; o: T.FilterOptions; modes: { value: string; label: string }[] }) {
  const sel = (name: keyof SalesFilters, label: string, opts: { value: string; label: string }[], all = "Бүгд"): FilterField => ({
    type: "select",
    name,
    label,
    value: f[name],
    options: [{ value: "", label: all }, ...opts],
  });
  const fields: FilterField[] = [
    { type: "date", name: "from", label: "Эхлэх огноо", value: f.from },
    { type: "date", name: "to", label: "Дуусах огноо", value: f.to },
    sel("channelId", "Борлуулалтын суваг", o.channels.map((c) => ({ value: c.id, label: c.name }))),
    sel("repId", "Худалдааны төлөөлөгч", o.reps.map((r) => ({ value: r.id, label: r.name }))),
    { type: "select", name: "mode", label: "Сувгийн ангилал", value: f.mode, options: modes },
  ];
  const advanced: FilterField[] = [
    sel("departmentId", "Борлуулалтын хэлтэс", o.departments.map((d) => ({ value: d.id, label: d.name }))),
    sel("deliveryId", "Түгээгч (борлуулагч)", o.delivery.map((r) => ({ value: r.id, label: r.name }))),
    { type: "search", name: "customer", label: "Харилцагч", value: f.customer, placeholder: "Нэр эсвэл код" },
    { type: "search", name: "product", label: "Бүтээгдэхүүн", value: f.product, placeholder: "Нэр" },
    { type: "search", name: "productCode", label: "Бүтээгдэхүүний код", value: f.productCode },
    ...(o.brands.length ? [sel("brand", "Брэнд", o.brands.map((b) => ({ value: b, label: b })))] : []),
    sel("branch", "Салбар", o.branches.map((b) => ({ value: b, label: b }))),
    sel("payment", "Төлбөрийн төрөл", o.payments.map((b) => ({ value: b, label: b }))),
    { type: "search", name: "shipment", label: "Ачилтын дугаар", value: f.shipment },
    { type: "search", name: "invoice", label: "Падааны дугаар", value: f.invoice },
    sel("status", "Гүйлгээний төлөв", o.statuses.map((b) => ({ value: b, label: b }))),
  ];
  // Drill-down ids (product / customer) stay in the URL through filter changes.
  const hidden: Record<string, string> = { tab };
  if (f.productId) hidden.productId = f.productId;
  if (f.customerId) hidden.customerId = f.customerId;
  return (
    <>
      <div className="mb-1 flex items-center gap-3 text-sm">
        {f.from || f.to ? <Link className="font-semibold text-primary underline" href={`${BASE}?${filterQuery({ ...f, from: "", to: "" }, { tab })}`}>Бүх хугацааг харах</Link> : <span className="font-semibold">Бүх хугацаа</span>}
        <span className="text-muted-foreground">Татагдсан мэдээлэл</span>
      </div>
      <FilterBar action={BASE} fields={fields} advanced={advanced} hidden={hidden} active={activeFilterCount(f)} clearHref={`${BASE}?tab=${tab}`} />
    </>
  );
}

export default function SalesAnalyticsPage() {
  useTitle("Борлуулалтын шинжилгээ");
  const [sp] = useSearchParams();
  const raw = sp.get("tab");
  const tabParam: TabKey = TABS.some((t) => t.key === raw) ? (raw as TabKey) : "overview";
  // The live tab reads GPS.mn directly (live-orders endpoint); it only needs the page header data.
  const apiQs = new URLSearchParams(sp);
  apiQs.set("tab", tabParam === "live" ? "live" : tabParam);
  const state = useApi<T.PageData>(`/api/management/sales-analytics?${apiQs.toString()}`, { revive: false });

  return (
    <Page state={state}>
      {(d) => {
        const tab = tabParam;
        const f = d.filters;
        const sync = d.lastSync;
        const q = filterQuery({ ...f, productId: "", customerId: "" });
        if (tab === "settings" && !d.can.manage) return <NotFound />;
        // Data of the previous tab can still be on screen while the next one loads.
        const stale = d.tab !== tab;
        return (
          <div className="min-w-0">
            <PageHeader
              title="Борлуулалтын шинжилгээ"
              subtitle={tab === "live" ? "GPS.mn · Харилцагчид → Захиалгын жагсаалт" : `BTGT GPS-ийн борлуулалтын дата. Сүүлд шинэчилсэн: ${formatDateTime(sync.lastSyncAt)}${sync.active ? " · таталт явагдаж байна" : ""}`}
            />
            <Tabs label="Борлуулалтын шинжилгээний хэсгүүд" active={tab} items={TABS.map((t) => ({ key: t.key, label: t.label, href: `${BASE}?tab=${t.key}${ANALYTICS.includes(t.key) && q ? `&${q}` : ""}` }))} />
            {ANALYTICS.includes(tab) && d.options && <Filters f={f} tab={tab} o={d.options} modes={d.modes} />}
            {stale ? (
              <Loading />
            ) : (
              <>
                {tab === "overview" && <OverviewTab f={f} data={d.data as T.OverviewData} lastSync={{ lastSyncAt: sync.lastSyncAt, active: Boolean(sync.active) }} />}
                {tab === "live" && <LiveOrders today={d.today} canExport={d.can.export} />}
                {tab === "products" && <ProductsTab f={f} data={d.data as T.ProductsData} />}
                {tab === "channels" && <ChannelsTab f={f} data={d.data as { rows: T.ChannelRow[] }} />}
                {tab === "reps" && <RepsTab f={f} data={d.data as { rows: T.RepRow[] }} />}
                {tab === "customers" && <CustomersTab f={f} data={d.data as T.CustomersData} />}
                {tab === "invoices" && <InvoicesTab f={f} data={d.data as { page: number; list: T.Paged<T.InvoiceRow> }} />}
                {tab === "sync" && <SyncTab canSync={d.can.sync} today={d.today} data={d.data as SyncData} />}
                {tab === "settings" && <SettingsTab today={d.today} data={d.data as SettingsData} />}
              </>
            )}
          </div>
        );
      }}
    </Page>
  );
}
