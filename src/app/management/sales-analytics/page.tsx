import Link from "next/link";
import { notFound } from "next/navigation";
import { adminPage, adminTitle } from "@/server/page-guards";
import { getSetting } from "@/server/settings";
import { btgtCan } from "@/server/btgt/permissions";
import { activeFilterCount, filterOptions, filterQuery, lastSyncInfo, parseFilters, type SalesFilters } from "@/server/btgt/analytics";
import { CLASSIFICATION_MODES, MODE_LABELS } from "@/server/btgt/classify";
import { LiveOrders } from "./live-orders";
import { formatDateTime, ubDayKey } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/ui/tabs";
import { FilterBar, type FilterField } from "@/components/filter-bar";
import { ChannelsTab, CustomersTab, InvoicesTab, OverviewTab, ProductsTab, RepsTab } from "./tabs-analytics";
import { SyncTab } from "./tab-sync";
import { SettingsTab } from "./tab-settings";
import { BASE } from "./ui";

export const generateMetadata = adminTitle("Борлуулалтын шинжилгээ");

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

type SP = Record<string, string | string[] | undefined>;

async function Filters({ f, tab }: { f: SalesFilters; tab: TabKey }) {
  const o = await filterOptions();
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
    { type: "select", name: "mode", label: "Сувгийн ангилал", value: f.mode, options: CLASSIFICATION_MODES.map((m) => ({ value: m, label: MODE_LABELS[m] })) },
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
  return <>
    <div className="mb-1 flex items-center gap-3 text-sm">
      {f.from || f.to ? <Link className="font-semibold text-primary underline" href={`${BASE}?${filterQuery({ ...f, from: "", to: "" }, { tab })}`}>Бүх хугацааг харах</Link> : <span className="font-semibold">Бүх хугацаа</span>}
      <span className="text-muted-foreground">Татагдсан мэдээлэл</span>
    </div>
    <FilterBar action={BASE} fields={fields} advanced={advanced} hidden={hidden} active={activeFilterCount(f)} clearHref={`${BASE}?tab=${tab}`} />
  </>;
}

export default async function SalesAnalyticsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await adminPage();
  if (!btgtCan(me, "btgt.view")) notFound();
  const sp = await searchParams;
  const raw = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: TabKey = TABS.some((t) => t.key === raw) ? (raw as TabKey) : "overview";
  const f = parseFilters(sp, await getSetting("btgt.classificationMode"));
  const sync = await lastSyncInfo();
  const q = filterQuery({ ...f, productId: "", customerId: "" });

  return (
    <div className="min-w-0">
      <PageHeader
        title="Борлуулалтын шинжилгээ"
        subtitle={tab === "live" ? "GPS.mn · Харилцагчид → Захиалгын жагсаалт" : `BTGT GPS-ийн борлуулалтын дата. Сүүлд шинэчилсэн: ${formatDateTime(sync.lastSyncAt)}${sync.active ? " · таталт явагдаж байна" : ""}`}
      />
      <Tabs label="Борлуулалтын шинжилгээний хэсгүүд" active={tab} items={TABS.map((t) => ({ key: t.key, label: t.label, href: `${BASE}?tab=${t.key}${ANALYTICS.includes(t.key) && q ? `&${q}` : ""}` }))} />
      {ANALYTICS.includes(tab) && <Filters f={f} tab={tab} />}
      {tab === "overview" && <OverviewTab f={f} sp={sp} lastSync={{ lastSyncAt: sync.lastSyncAt, active: Boolean(sync.active) }} />}
      {tab === "live" && <LiveOrders today={ubDayKey(new Date())} canExport={btgtCan(me, "btgt.export")} />}
      {tab === "products" && <ProductsTab f={f} sp={sp} />}
      {tab === "channels" && <ChannelsTab f={f} />}
      {tab === "reps" && <RepsTab f={f} />}
      {tab === "customers" && <CustomersTab f={f} sp={sp} />}
      {tab === "invoices" && <InvoicesTab f={f} sp={sp} />}
      {tab === "sync" && <SyncTab canSync={btgtCan(me, "btgt.sync")} />}
      {tab === "settings" && (btgtCan(me, "btgt.manage") ? <SettingsTab sp={sp} /> : notFound())}
    </div>
  );
}
