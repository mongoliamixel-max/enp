// Sales analytics over the synchronised BTGT data. Everything is filtered,
// aggregated, sorted and paginated in SQL (parameterised Prisma.sql, plain
// MySQL/MariaDB syntax); the browser only receives one page of results.
//
// Amount semantics are kept apart:
//   orderAmount     — "Захиалгын дүн" from the shipment order list
//   deliveredAmount — "Хүргэсэн дүн";  returnAmount — "Буцаалт"
//   lineTotal       — canonical invoice lines (#print1x), used for products
// Net sales (delivered − returns) is shown only when every order in the
// selection has both values. Purchased quantity is NOT store inventory.
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { ubDayKey } from "@/lib/format";
import { channelExpr, isClassificationMode, sourceExpr, unclassifiedChannelId, type ChannelSource, type ClassificationMode } from "@/server/btgt/classify";
import { num } from "@/server/btgt/numbers";

export type SalesFilters = {
  from: string;
  to: string;
  mode: ClassificationMode;
  departmentId: string;
  channelId: string;
  repId: string;
  deliveryId: string;
  customer: string;
  customerId: string;
  product: string;
  productCode: string;
  productId: string;
  brand: string;
  branch: string;
  payment: string;
  shipment: string;
  invoice: string;
  status: string;
};

export const FILTER_KEYS = ["from", "to", "mode", "departmentId", "channelId", "repId", "deliveryId", "customer", "customerId", "product", "productCode", "productId", "brand", "branch", "payment", "shipment", "invoice", "status"] as const;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const text = (v: string | string[] | undefined, max = 120) => one(v).trim().slice(0, max);

/** URL search params -> validated filters (defaults: all imported dates, the configured mode). */
export function parseFilters(sp: Record<string, string | string[] | undefined>, defaultMode: string = "AUTO"): SalesFilters {
  let from = one(sp.from);
  let to = one(sp.to);
  if (!DAY_RE.test(from)) from = "";
  if (!DAY_RE.test(to)) to = "";
  if (from && to && from > to) [from, to] = [to, from];
  const modeRaw = one(sp.mode);
  return {
    from,
    to,
    mode: isClassificationMode(modeRaw) ? modeRaw : isClassificationMode(defaultMode) ? defaultMode : "AUTO",
    departmentId: text(sp.departmentId, 64),
    channelId: text(sp.channelId, 64),
    repId: text(sp.repId, 64),
    deliveryId: text(sp.deliveryId, 64),
    customer: text(sp.customer),
    customerId: text(sp.customerId, 64),
    product: text(sp.product),
    productCode: text(sp.productCode, 64),
    productId: text(sp.productId, 64),
    brand: text(sp.brand),
    branch: text(sp.branch),
    payment: text(sp.payment, 64),
    shipment: text(sp.shipment, 64),
    invoice: text(sp.invoice, 64),
    status: text(sp.status, 64),
  };
}

/** Non-default filters as a query string (links keep the selection). */
export function filterQuery(f: SalesFilters, extra: Record<string, string | number | undefined> = {}): string {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) if (f[k]) p.set(k, String(f[k]));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") p.set(k, String(v));
  return p.toString();
}

export function activeFilterCount(f: SalesFilters): number {
  return FILTER_KEYS.filter((k) => k !== "mode" && f[k]).length;
}

const like = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

const FROM_ORDERS = Prisma.sql`FROM btgt_orders o LEFT JOIN btgt_shipments s ON s.id = o.shipmentId LEFT JOIN btgt_customers c ON c.id = o.customerId`;
const FROM_ITEMS = Prisma.sql`FROM btgt_orders o LEFT JOIN btgt_shipments s ON s.id = o.shipmentId LEFT JOIN btgt_customers c ON c.id = o.customerId JOIN btgt_order_items i ON i.orderId = o.id JOIN btgt_products p ON p.id = i.productId`;

type Ctx = { f: SalesFilters; ch: Prisma.Sql; src: Prisma.Sql; unclassified: string };

async function ctx(f: SalesFilters): Promise<Ctx> {
  const unclassified = await unclassifiedChannelId();
  return { f, ch: channelExpr(f.mode, unclassified), src: sourceExpr(f.mode), unclassified };
}

function productConds(f: SalesFilters, alias: "p" | "pp"): Prisma.Sql[] {
  const a = Prisma.raw(alias);
  const out: Prisma.Sql[] = [];
  if (f.productId) out.push(Prisma.sql`${a}.id = ${f.productId}`);
  if (f.productCode) out.push(Prisma.sql`${a}.code LIKE ${like(f.productCode)}`);
  if (f.product) out.push(Prisma.sql`${a}.name LIKE ${like(f.product)}`);
  if (f.brand) out.push(Prisma.sql`${a}.brand = ${f.brand}`);
  return out;
}

/** WHERE for order-level queries; product filters become EXISTS on the lines. */
function orderWhere(c: Ctx, items = false): Prisma.Sql {
  const f = c.f;
  const conds: Prisma.Sql[] = [];
  if (f.from) conds.push(Prisma.sql`o.orderDate >= ${f.from}`);
  if (f.to) conds.push(Prisma.sql`o.orderDate <= ${f.to}`);
  if (f.channelId) conds.push(Prisma.sql`${c.ch} = ${f.channelId}`);
  if (f.departmentId) conds.push(Prisma.sql`o.repDepartmentId = ${f.departmentId}`);
  if (f.repId) conds.push(Prisma.sql`o.orderTakerId = ${f.repId}`);
  if (f.deliveryId) conds.push(Prisma.sql`o.deliveryPersonId = ${f.deliveryId}`);
  if (f.customerId) conds.push(Prisma.sql`o.customerId = ${f.customerId}`);
  if (f.customer) conds.push(Prisma.sql`(c.name LIKE ${like(f.customer)} OR c.code LIKE ${like(f.customer)})`);
  if (f.branch) conds.push(Prisma.sql`s.branch = ${f.branch}`);
  if (f.payment) conds.push(Prisma.sql`o.paymentMethod = ${f.payment}`);
  if (f.shipment) conds.push(Prisma.sql`s.externalId = ${f.shipment}`);
  if (f.invoice) conds.push(Prisma.sql`o.invoiceNumber LIKE ${like(f.invoice)}`);
  if (f.status) conds.push(Prisma.sql`o.status = ${f.status}`);
  const pc = productConds(f, items ? "p" : "pp");
  if (pc.length) {
    if (items) conds.push(...pc);
    else conds.push(Prisma.sql`EXISTS (SELECT 1 FROM btgt_order_items ii JOIN btgt_products pp ON pp.id = ii.productId WHERE ii.orderId = o.id AND ${Prisma.join(pc, " AND ")})`);
  }
  return conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, " AND ")}` : Prisma.sql`WHERE 1=1`;
}

export const PAGE_SIZE = 50;

// ------------------------------------------------------------------ overview

export async function salesSummary(f: SalesFilters) {
  const c = await ctx(f);
  const [o] = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT COUNT(*) AS invoices, COUNT(DISTINCT o.customerId) AS customers,
      SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount, SUM(o.returnAmount) AS returnAmount,
      SUM(CASE WHEN o.deliveredAmount IS NULL OR o.returnAmount IS NULL THEN 1 ELSE 0 END) AS netUnknown,
      SUM(CASE WHEN o.detailStatus = 'DONE' THEN 1 ELSE 0 END) AS detailed,
      SUM(CASE WHEN o.detailStatus = 'FAILED' THEN 1 ELSE 0 END) AS failed
    ${FROM_ORDERS} ${orderWhere(c)}`;
  const [i] = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT COUNT(DISTINCT i.productId) AS products, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount
    ${FROM_ITEMS} ${orderWhere(c, true)}`;
  const invoices = num(o.invoices);
  const netKnown = invoices > 0 && num(o.netUnknown) === 0;
  return {
    invoices,
    customers: num(o.customers),
    orderAmount: num(o.orderAmount),
    deliveredAmount: num(o.deliveredAmount),
    returnAmount: num(o.returnAmount),
    netSales: netKnown ? num(o.deliveredAmount) - num(o.returnAmount) : null,
    products: num(i.products),
    qty: num(i.qty),
    lineAmount: num(i.amount),
    detailed: num(o.detailed),
    failed: num(o.failed),
    completeness: invoices ? Math.floor((num(o.detailed) / invoices) * 100) : 100,
  };
}

export async function salesTrend(f: SalesFilters, unit: "day" | "month") {
  const c = await ctx(f);
  const key = unit === "day" ? Prisma.sql`o.orderDate` : Prisma.sql`LEFT(o.orderDate, 7)`;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT ${key} AS k, COUNT(*) AS invoices, SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount
    ${FROM_ORDERS} ${orderWhere(c)} GROUP BY k ORDER BY k`;
  return rows.map((r) => ({ key: String(r.k).startsWith("0000-") ? "Огноогүй" : String(r.k), invoices: num(r.invoices), orderAmount: num(r.orderAmount), deliveredAmount: num(r.deliveredAmount) }));
}

export async function channelList() {
  return prisma.btgtSalesChannel.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, code: true, isSystem: true } });
}

export async function salesByChannel(f: SalesFilters) {
  const c = await ctx(f);
  const [channels, orders, items] = await Promise.all([
    channelList(),
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT ${c.ch} AS ch, COUNT(*) AS invoices, COUNT(DISTINCT o.customerId) AS customers, SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount
      ${FROM_ORDERS} ${orderWhere(c)} GROUP BY ch`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT ${c.ch} AS ch, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT i.productId) AS products
      ${FROM_ITEMS} ${orderWhere(c, true)} GROUP BY ch`,
  ]);
  return channels.map((ch) => {
    const o = orders.find((r) => r.ch === ch.id);
    const i = items.find((r) => r.ch === ch.id);
    return {
      ...ch,
      invoices: num(o?.invoices),
      customers: num(o?.customers),
      orderAmount: num(o?.orderAmount),
      deliveredAmount: num(o?.deliveredAmount),
      qty: num(i?.qty),
      amount: num(i?.amount),
      products: num(i?.products),
    };
  });
}

// ------------------------------------------------------------------ products

export type ProductSort = "amount" | "qty" | "name" | "customers";

function productOrder(sort: ProductSort) {
  if (sort === "qty") return Prisma.sql`qty DESC`;
  if (sort === "name") return Prisma.sql`p.name ASC`;
  if (sort === "customers") return Prisma.sql`customers DESC`;
  return Prisma.sql`amount DESC`;
}

/** Product × channel matrix (one page of products, every channel as columns). */
export async function productMatrix(f: SalesFilters, page = 1, sort: ProductSort = "amount", pageSize = PAGE_SIZE) {
  const c = await ctx(f);
  const where = orderWhere(c, true);
  const [[cnt], channels] = await Promise.all([prisma.$queryRaw<Record<string, unknown>[]>`SELECT COUNT(DISTINCT i.productId) AS n ${FROM_ITEMS} ${where}`, channelList()]);
  const total = num(cnt?.n);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT p.id, p.code, p.name, p.brand, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.customerId) AS customers
    ${FROM_ITEMS} ${where} GROUP BY p.id, p.code, p.name, p.brand ORDER BY ${productOrder(sort)}, p.code ASC
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const ids = rows.map((r) => String(r.id));
  const cells = ids.length
    ? await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT i.productId AS pid, ${c.ch} AS ch, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount
        ${FROM_ITEMS} ${where} AND i.productId IN (${Prisma.join(ids)}) GROUP BY pid, ch`
    : [];
  return {
    total,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    channels,
    rows: rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      brand: r.brand ? String(r.brand) : null,
      qty: num(r.qty),
      amount: num(r.amount),
      customers: num(r.customers),
      byChannel: Object.fromEntries(channels.map((ch) => {
        const x = cells.find((cl) => cl.pid === r.id && cl.ch === ch.id);
        return [ch.id, { qty: num(x?.qty), amount: num(x?.amount) }];
      })),
    })),
  };
}

/** One product: by channel, representative, customer (stores that bought it) and recent invoices. */
export async function productDrill(f: SalesFilters, productId: string) {
  const product = await prisma.btgtProduct.findUnique({ where: { id: productId } });
  if (!product) return null;
  const pf = { ...f, productId };
  const c = await ctx(pf);
  const where = orderWhere(c, true);
  const [byChannel, byRep, byCustomer, invoices] = await Promise.all([
    salesByChannel(pf),
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT e.id, e.name, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.customerId) AS customers
      ${FROM_ITEMS} LEFT JOIN btgt_employees e ON e.id = o.orderTakerId ${where} GROUP BY e.id, e.name ORDER BY amount DESC LIMIT 50`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT c.id, c.name, c.code, c.address, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.id) AS invoices, MAX(o.orderDate) AS lastDate
      ${FROM_ITEMS} ${where} GROUP BY c.id, c.name, c.code, c.address ORDER BY amount DESC LIMIT 100`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT o.id, o.invoiceNumber, o.orderDate, c.name AS customer, i.totalQty AS qty, i.unitPrice, i.lineTotal AS amount
      ${FROM_ITEMS} ${where} ORDER BY o.orderDate DESC, o.invoiceNumber DESC LIMIT 50`,
  ]);
  return {
    product,
    byChannel,
    byRep: byRep.map((r) => ({ id: r.id ? String(r.id) : null, name: r.name ? String(r.name) : "Тодорхойгүй", qty: num(r.qty), amount: num(r.amount), customers: num(r.customers) })),
    byCustomer: byCustomer.map((r) => ({ id: r.id ? String(r.id) : null, name: r.name ? String(r.name) : "Тодорхойгүй", code: r.code ? String(r.code) : "", address: r.address ? String(r.address) : "", qty: num(r.qty), amount: num(r.amount), invoices: num(r.invoices), lastDate: String(r.lastDate ?? "") })),
    invoices: invoices.map((r) => ({ id: String(r.id), invoiceNumber: r.invoiceNumber ? String(r.invoiceNumber) : "—", orderDate: r.orderDate === "0000-00-00" ? "Огноогүй" : String(r.orderDate), customer: r.customer ? String(r.customer) : "—", qty: num(r.qty), unitPrice: num(r.unitPrice), amount: num(r.amount) })),
  };
}

// ------------------------------------------------------------------ representatives

export async function salesByRep(f: SalesFilters) {
  const c = await ctx(f);
  const [orders, items] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT o.orderTakerId AS id, e.name, COUNT(*) AS invoices, COUNT(DISTINCT o.customerId) AS customers, SUM(o.orderAmount) AS orderAmount, SUM(o.deliveredAmount) AS deliveredAmount,
        SUM(CASE WHEN o.repChannelId IS NULL THEN 1 ELSE 0 END) AS unclassified
      ${FROM_ORDERS} LEFT JOIN btgt_employees e ON e.id = o.orderTakerId ${orderWhere(c)} GROUP BY o.orderTakerId, e.name ORDER BY orderAmount DESC LIMIT 300`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT o.orderTakerId AS id, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT i.productId) AS products
      ${FROM_ITEMS} ${orderWhere(c, true)} GROUP BY o.orderTakerId`,
  ]);
  const today = ubDayKey(new Date());
  const ids = orders.map((r) => r.id).filter((x): x is string => typeof x === "string");
  const assignments = ids.length
    ? await prisma.btgtEmployeeAssignment.findMany({
        where: { btgtEmployeeId: { in: ids }, startDate: { lte: today }, OR: [{ endDate: null }, { endDate: { gte: today } }] },
        include: { channel: { select: { name: true } }, department: { select: { name: true } } },
        orderBy: { startDate: "desc" },
      })
    : [];
  return orders.map((r) => {
    const i = items.find((x) => x.id === r.id);
    const a = assignments.find((x) => x.btgtEmployeeId === r.id && x.channelId);
    const d = assignments.find((x) => x.btgtEmployeeId === r.id && x.departmentId);
    return {
      id: r.id ? String(r.id) : null,
      name: r.name ? String(r.name) : "Тодорхойгүй",
      channel: a?.channel?.name ?? null,
      department: d?.department?.name ?? null,
      invoices: num(r.invoices),
      customers: num(r.customers),
      orderAmount: num(r.orderAmount),
      deliveredAmount: num(r.deliveredAmount),
      unclassified: num(r.unclassified),
      qty: num(i?.qty),
      amount: num(i?.amount),
      products: num(i?.products),
    };
  });
}

// ------------------------------------------------------------------ customers

export type CustomerSort = "amount" | "qty" | "name" | "invoices";

export async function salesByCustomer(f: SalesFilters, page = 1, sort: CustomerSort = "amount", pageSize = PAGE_SIZE) {
  const c = await ctx(f);
  const where = orderWhere(c, true);
  const order = sort === "name" ? Prisma.sql`c.name ASC` : sort === "qty" ? Prisma.sql`qty DESC` : sort === "invoices" ? Prisma.sql`invoices DESC` : Prisma.sql`amount DESC`;
  const [[cnt]] = await Promise.all([prisma.$queryRaw<Record<string, unknown>[]>`SELECT COUNT(DISTINCT o.customerId) AS n ${FROM_ITEMS} ${where}`]);
  const total = num(cnt?.n);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT c.id, c.name, c.code, c.address, COUNT(DISTINCT o.id) AS invoices, COUNT(DISTINCT i.productId) AS products,
      SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, MAX(o.orderDate) AS lastDate,
      MAX(${c.ch}) AS ch, MAX(${c.src}) AS src, COUNT(DISTINCT ${c.ch}) AS channelCount
    ${FROM_ITEMS} ${where} GROUP BY c.id, c.name, c.code, c.address ORDER BY ${order}, c.name ASC
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const channels = await channelList();
  return {
    total,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    rows: rows.map((r) => ({
      id: r.id ? String(r.id) : null,
      name: r.name ? String(r.name) : "Тодорхойгүй",
      code: r.code ? String(r.code) : "",
      address: r.address ? String(r.address) : "",
      invoices: num(r.invoices),
      products: num(r.products),
      qty: num(r.qty),
      amount: num(r.amount),
      lastDate: String(r.lastDate ?? ""),
      // A customer whose orders fall into several channels in the period shows "Олон".
      channel: num(r.channelCount) > 1 ? "Олон суваг" : (channels.find((ch) => ch.id === r.ch)?.name ?? "Ангилаагүй"),
      source: (num(r.channelCount) > 1 ? "NONE" : String(r.src)) as ChannelSource,
    })),
  };
}

export async function customerDrill(f: SalesFilters, customerId: string) {
  const customer = await prisma.btgtCustomer.findUnique({ where: { id: customerId }, include: { assignments: { include: { channel: { select: { name: true } } }, orderBy: { startDate: "desc" } } } });
  if (!customer) return null;
  const cf = { ...f, customerId };
  const c = await ctx(cf);
  const [products, invoices] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT p.id, p.code, p.name, SUM(i.totalQty) AS qty, SUM(i.lineTotal) AS amount, COUNT(DISTINCT o.id) AS invoices, MAX(o.orderDate) AS lastDate
      ${FROM_ITEMS} ${orderWhere(c, true)} GROUP BY p.id, p.code, p.name ORDER BY amount DESC LIMIT 200`,
    invoiceList(cf, 1, 50),
  ]);
  return {
    customer,
    products: products.map((r) => ({ id: String(r.id), code: String(r.code), name: String(r.name), qty: num(r.qty), amount: num(r.amount), invoices: num(r.invoices), lastDate: String(r.lastDate ?? "") })),
    invoices,
  };
}

// ------------------------------------------------------------------ invoices

export async function invoiceList(f: SalesFilters, page = 1, pageSize = PAGE_SIZE) {
  const c = await ctx(f);
  const where = orderWhere(c);
  const [[cnt], channels] = await Promise.all([prisma.$queryRaw<Record<string, unknown>[]>`SELECT COUNT(*) AS n ${FROM_ORDERS} ${where}`, channelList()]);
  const total = num(cnt?.n);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT o.id, o.invoiceNumber, o.orderDate, o.paymentMethod, o.status, o.orderAmount, o.deliveredAmount, o.returnAmount, o.invoiceAmount, o.invoiceQty, o.detailStatus,
      c.name AS customer, c.code AS customerCode, et.name AS orderTaker, ed.name AS deliveryPerson, s.externalId AS shipment, s.branch,
      ${c.ch} AS ch, ${c.src} AS src
    ${FROM_ORDERS} LEFT JOIN btgt_employees et ON et.id = o.orderTakerId LEFT JOIN btgt_employees ed ON ed.id = o.deliveryPersonId
    ${where} ORDER BY o.orderDate DESC, o.invoiceNumber DESC, o.id ASC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  return {
    total,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    rows: rows.map((r) => ({
      id: String(r.id),
      invoiceNumber: r.invoiceNumber ? String(r.invoiceNumber) : "—",
      orderDate: r.orderDate === "0000-00-00" ? "Огноогүй" : String(r.orderDate),
      paymentMethod: r.paymentMethod ? String(r.paymentMethod) : "",
      status: r.status ? String(r.status) : "",
      orderAmount: r.orderAmount == null ? null : num(r.orderAmount),
      deliveredAmount: r.deliveredAmount == null ? null : num(r.deliveredAmount),
      returnAmount: r.returnAmount == null ? null : num(r.returnAmount),
      invoiceAmount: r.invoiceAmount == null ? null : num(r.invoiceAmount),
      invoiceQty: r.invoiceQty == null ? null : num(r.invoiceQty),
      detailStatus: String(r.detailStatus),
      customer: r.customer ? String(r.customer) : "—",
      customerCode: r.customerCode ? String(r.customerCode) : "",
      orderTaker: r.orderTaker ? String(r.orderTaker) : "—",
      deliveryPerson: r.deliveryPerson ? String(r.deliveryPerson) : "—",
      shipment: r.shipment ? String(r.shipment) : "",
      branch: r.branch ? String(r.branch) : "",
      channel: channels.find((ch) => ch.id === r.ch)?.name ?? "Ангилаагүй",
      source: String(r.src) as ChannelSource,
    })),
  };
}

export async function invoiceDetail(id: string, mode: ClassificationMode) {
  const o = await prisma.btgtOrder.findUnique({
    where: { id },
    include: {
      customer: true,
      orderTaker: true,
      deliveryPerson: true,
      shipment: { select: { externalId: true, branch: true, distributor: true, vehicle: true, shipDate: true, locked: true } },
      items: { include: { product: { select: { code: true, name: true, barcode: true } } }, orderBy: { lineNo: "asc" } },
    },
  });
  if (!o) return null;
  const channels = await channelList();
  const name = (cid: string | null) => (cid ? (channels.find((c) => c.id === cid)?.name ?? null) : null);
  const effective = mode === "CUSTOMER" ? o.customerChannelId : mode === "REPRESENTATIVE" ? o.repChannelId : (o.customerChannelId ?? o.repChannelId);
  const source: ChannelSource = effective ? (effective === o.customerChannelId && mode !== "REPRESENTATIVE" ? "CUSTOMER" : "REPRESENTATIVE") : "NONE";
  return { order: o, customerChannel: name(o.customerChannelId), repChannel: name(o.repChannelId), channel: name(effective) ?? "Ангилаагүй", source };
}

// ------------------------------------------------------------------ filter options

export async function filterOptions() {
  const [channels, departments, reps, delivery, branches, payments, statuses, brands] = await Promise.all([
    channelList(),
    prisma.btgtSalesDepartment.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.btgtEmployee.findMany({ where: { ordersTaken: { some: {} } }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 500 }),
    prisma.btgtEmployee.findMany({ where: { ordersDelivered: { some: {} } }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 500 }),
    prisma.btgtShipment.findMany({ where: { branch: { not: null } }, distinct: ["branch"], select: { branch: true }, orderBy: { branch: "asc" }, take: 100 }),
    prisma.btgtOrder.findMany({ where: { paymentMethod: { not: null } }, distinct: ["paymentMethod"], select: { paymentMethod: true }, orderBy: { paymentMethod: "asc" }, take: 50 }),
    prisma.btgtOrder.findMany({ where: { status: { not: null } }, distinct: ["status"], select: { status: true }, orderBy: { status: "asc" }, take: 50 }),
    prisma.btgtProduct.findMany({ where: { brand: { not: null } }, distinct: ["brand"], select: { brand: true }, orderBy: { brand: "asc" }, take: 200 }),
  ]);
  return {
    channels,
    departments,
    reps,
    delivery,
    branches: branches.map((b) => b.branch!).filter(Boolean),
    payments: payments.map((p) => p.paymentMethod!).filter(Boolean),
    statuses: statuses.map((s) => s.status!).filter(Boolean),
    brands: brands.map((b) => b.brand!).filter(Boolean),
  };
}

export async function lastSyncInfo() {
  const [conn, active, last] = await Promise.all([
    prisma.btgtConnection.findUnique({ where: { id: "default" } }),
    prisma.btgtSyncJob.findFirst({ where: { status: { in: ["PENDING", "RUNNING"] } }, select: { id: true, dateFrom: true, dateTo: true } }),
    prisma.btgtSyncJob.findFirst({ where: { status: { in: ["COMPLETED", "PARTIAL", "FAILED"] } }, orderBy: { finishedAt: "desc" }, select: { status: true, finishedAt: true, dateFrom: true, dateTo: true } }),
  ]);
  return { lastSyncAt: conn?.lastSyncAt ?? null, syncedThrough: conn?.syncedThrough ?? null, active, last };
}

// Building blocks for streaming exports (same filters, same SQL).
export { ctx as analyticsContext, orderWhere, FROM_ITEMS, FROM_ORDERS };
