// Real XLSX reports (ExcelJS streaming writer: rows are committed as they are
// produced, so memory stays bounded for large selections). Every report uses
// the same filters, classification mode and SQL as the screen. Codes and
// barcodes are written as text, quantities and money as numbers. Text that
// could be interpreted as a formula is neutralised.
import ExcelJS from "exceljs";
import { PassThrough, Readable } from "stream";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { formatDateTime } from "@/lib/format";
import { MODE_LABELS, SOURCE_LABELS, type ChannelSource } from "@/server/btgt/classify";
import { num } from "@/server/btgt/numbers";
import {
  analyticsContext,
  channelList,
  FROM_ITEMS,
  invoiceList,
  orderWhere,
  productMatrix,
  salesByChannel,
  salesByCustomer,
  salesByRep,
  salesSummary,
  salesTrend,
  type SalesFilters,
} from "@/server/btgt/analytics";

export const EXPORT_TYPES = {
  summary: "Ерөнхий тайлан",
  channels: "Сувгийн тайлан",
  reps: "Худалдааны төлөөлөгчийн тайлан",
  products: "Бүтээгдэхүүний тайлан",
  customers: "Харилцагчийн тайлан",
  invoices: "Падааны жагсаалт",
  details: "Дэлгэрэнгүй борлуулалтын дата",
  matrix: "Харилцагч-Бүтээгдэхүүний матриц",
} as const;
export type ExportType = keyof typeof EXPORT_TYPES;
export const isExportType = (v: string): v is ExportType => v in EXPORT_TYPES;

/** Prevent spreadsheet formula injection (=, +, -, @, tab, CR at the start). */
export function safeText(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

const AMOUNT = "#,##0";
const QTY = "#,##0.###";
const MAX_MATRIX_PRODUCTS = 250;
const CHUNK = 1000;

type Col = { header: string; width: number; kind?: "text" | "amount" | "qty" | "int" };

type Ctx = { wb: ExcelJS.stream.xlsx.WorkbookWriter; f: SalesFilters; filterText: string; completeness: string };

function filterLines(f: SalesFilters, names: Record<string, string>): string {
  const parts = [`Хугацаа: ${f.from || f.to ? `${f.from || "Эхнээс"} — ${f.to || "Өнөөдөр"}` : "Бүх хугацаа"}`, `Ангилал: ${MODE_LABELS[f.mode]}`];
  const label: Record<string, string> = {
    departmentId: "Хэлтэс",
    channelId: "Суваг",
    repId: "ХТ",
    deliveryId: "Түгээгч",
    customer: "Харилцагч",
    customerId: "Харилцагч",
    product: "Бүтээгдэхүүн",
    productCode: "Код",
    productId: "Бүтээгдэхүүн",
    brand: "Брэнд",
    branch: "Салбар",
    payment: "Төлбөр",
    shipment: "Ачилт",
    invoice: "Падаан",
    status: "Төлөв",
  };
  for (const [k, l] of Object.entries(label)) {
    const v = f[k as keyof SalesFilters];
    if (v) parts.push(`${l}: ${names[k] ?? v}`);
  }
  return parts.join(" · ");
}

/** Title block + header row; returns the sheet (header frozen, autofilter on). */
function sheet(c: Ctx, name: string, title: string, cols: Col[]) {
  const ws = c.wb.addWorksheet(name.slice(0, 31), { views: [{ state: "frozen", ySplit: 5 }] });
  ws.columns = cols.map((col) => ({ width: col.width, style: col.kind === "amount" ? { numFmt: AMOUNT } : col.kind === "qty" ? { numFmt: QTY } : col.kind === "text" ? { numFmt: "@" } : {} }));
  const r1 = ws.addRow([title]);
  r1.font = { bold: true, size: 14 };
  r1.commit();
  ws.addRow([`Үүсгэсэн: ${formatDateTime(new Date())}`]).commit();
  ws.addRow([safeText(c.filterText)]).commit();
  ws.addRow([safeText(c.completeness)]).commit();
  const h = ws.addRow(cols.map((col) => col.header));
  h.font = { bold: true };
  h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F2F2" } };
  h.commit();
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: cols.length } };
  return ws;
}

function addRow(ws: ExcelJS.Worksheet, cols: Col[], values: unknown[]) {
  const row = ws.addRow(values.map((v, i) => (cols[i]?.kind === "amount" || cols[i]?.kind === "qty" || cols[i]?.kind === "int" ? (v == null || v === "" ? null : num(v)) : safeText(v))));
  row.commit();
}

function totalRow(ws: ExcelJS.Worksheet, values: unknown[]) {
  const row = ws.addRow(values.map((v) => (typeof v === "number" ? v : safeText(v))));
  row.font = { bold: true };
  row.commit();
}

async function names(f: SalesFilters): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const [ch, dep, rep, del, cus, pr] = await Promise.all([
    f.channelId ? prisma.btgtSalesChannel.findUnique({ where: { id: f.channelId }, select: { name: true } }) : null,
    f.departmentId ? prisma.btgtSalesDepartment.findUnique({ where: { id: f.departmentId }, select: { name: true } }) : null,
    f.repId ? prisma.btgtEmployee.findUnique({ where: { id: f.repId }, select: { name: true } }) : null,
    f.deliveryId ? prisma.btgtEmployee.findUnique({ where: { id: f.deliveryId }, select: { name: true } }) : null,
    f.customerId ? prisma.btgtCustomer.findUnique({ where: { id: f.customerId }, select: { name: true } }) : null,
    f.productId ? prisma.btgtProduct.findUnique({ where: { id: f.productId }, select: { name: true } }) : null,
  ]);
  if (ch) out.channelId = ch.name;
  if (dep) out.departmentId = dep.name;
  if (rep) out.repId = rep.name;
  if (del) out.deliveryId = del.name;
  if (cus) out.customerId = cus.name;
  if (pr) out.productId = pr.name;
  return out;
}

// ------------------------------------------------------------------ reports

async function summaryReport(c: Ctx) {
  const s = await salesSummary(c.f);
  const kpi: Col[] = [{ header: "Үзүүлэлт", width: 36 }, { header: "Утга", width: 20, kind: "amount" }];
  const ws = sheet(c, "Ерөнхий", EXPORT_TYPES.summary, kpi);
  const rows: [string, number | string][] = [
    ["Нийт захиалгын дүн", s.orderAmount],
    ["Хүргэлтийн дүн", s.deliveredAmount],
    ["Буцаалтын дүн", s.returnAmount],
    ["Цэвэр борлуулалт", s.netSales ?? "Баталгаажаагүй"],
    ["Падааны мөрийн дүн (бүтээгдэхүүнээр)", s.lineAmount],
    ["Нийт падаан", s.invoices],
    ["Нийт харилцагч", s.customers],
    ["Нийт бүтээгдэхүүний төрөл", s.products],
    ["Нийт борлуулсан ширхэг", s.qty],
    ["Дэлгэрэнгүй татагдсан падаан", s.detailed],
    ["Алдаатай падаан", s.failed],
  ];
  for (const r of rows) addRow(ws, [kpi[0], { ...kpi[1], kind: typeof r[1] === "number" ? "amount" : undefined }], r);
  ws.commit();

  const tcols: Col[] = [{ header: "Огноо", width: 14, kind: "text" }, { header: "Падаан", width: 10, kind: "int" }, { header: "Захиалгын дүн", width: 18, kind: "amount" }, { header: "Хүргэлтийн дүн", width: 18, kind: "amount" }];
  const tws = sheet(c, "Өдрөөр", "Өдөр тутмын борлуулалт", tcols);
  for (const t of await salesTrend(c.f, "day")) addRow(tws, tcols, [t.key, t.invoices, t.orderAmount, t.deliveredAmount]);
  tws.commit();
  const mws = sheet(c, "Сараар", "Сар тутмын борлуулалт", tcols);
  for (const t of await salesTrend(c.f, "month")) addRow(mws, tcols, [t.key, t.invoices, t.orderAmount, t.deliveredAmount]);
  mws.commit();
  await channelReport(c);
}

async function channelReport(c: Ctx) {
  const cols: Col[] = [
    { header: "Суваг", width: 22 },
    { header: "Падаан", width: 10, kind: "int" },
    { header: "Харилцагч", width: 12, kind: "int" },
    { header: "Захиалгын дүн", width: 18, kind: "amount" },
    { header: "Хүргэлтийн дүн", width: 18, kind: "amount" },
    { header: "Бүтээгдэхүүний төрөл", width: 14, kind: "int" },
    { header: "Ширхэг", width: 14, kind: "qty" },
    { header: "Мөрийн дүн", width: 18, kind: "amount" },
  ];
  const ws = sheet(c, "Суваг", EXPORT_TYPES.channels, cols);
  const rows = await salesByChannel(c.f);
  for (const r of rows) addRow(ws, cols, [r.name, r.invoices, r.customers, r.orderAmount, r.deliveredAmount, r.products, r.qty, r.amount]);
  totalRow(ws, ["Нийт", rows.reduce((a, r) => a + r.invoices, 0), "", rows.reduce((a, r) => a + r.orderAmount, 0), rows.reduce((a, r) => a + r.deliveredAmount, 0), "", rows.reduce((a, r) => a + r.qty, 0), rows.reduce((a, r) => a + r.amount, 0)]);
  ws.commit();
}

async function repReport(c: Ctx) {
  const cols: Col[] = [
    { header: "Худалдааны төлөөлөгч", width: 28 },
    { header: "Хэлтэс", width: 18 },
    { header: "Суваг (одоогийн)", width: 16 },
    { header: "Падаан", width: 10, kind: "int" },
    { header: "Харилцагч", width: 12, kind: "int" },
    { header: "Захиалгын дүн", width: 18, kind: "amount" },
    { header: "Хүргэлтийн дүн", width: 18, kind: "amount" },
    { header: "Бүтээгдэхүүний төрөл", width: 14, kind: "int" },
    { header: "Ширхэг", width: 14, kind: "qty" },
    { header: "Мөрийн дүн", width: 18, kind: "amount" },
  ];
  const ws = sheet(c, "ХТ", EXPORT_TYPES.reps, cols);
  const rows = await salesByRep(c.f);
  for (const r of rows) addRow(ws, cols, [r.name, r.department ?? "", r.channel ?? "Ангилаагүй", r.invoices, r.customers, r.orderAmount, r.deliveredAmount, r.products, r.qty, r.amount]);
  totalRow(ws, ["Нийт", "", "", rows.reduce((a, r) => a + r.invoices, 0), "", rows.reduce((a, r) => a + r.orderAmount, 0), rows.reduce((a, r) => a + r.deliveredAmount, 0), "", rows.reduce((a, r) => a + r.qty, 0), rows.reduce((a, r) => a + r.amount, 0)]);
  ws.commit();
}

async function productReport(c: Ctx) {
  const channels = await channelList();
  const cols: Col[] = [
    { header: "Код", width: 14, kind: "text" },
    { header: "Бүтээгдэхүүн", width: 36 },
    ...channels.flatMap((ch): Col[] => [
      { header: `${ch.name} ширхэг`, width: 12, kind: "qty" },
      { header: `${ch.name} дүн`, width: 16, kind: "amount" },
    ]),
    { header: "Нийт ширхэг", width: 14, kind: "qty" },
    { header: "Нийт дүн", width: 18, kind: "amount" },
    { header: "Харилцагчийн тоо", width: 12, kind: "int" },
  ];
  const ws = sheet(c, "Бүтээгдэхүүн", EXPORT_TYPES.products, cols);
  let qty = 0;
  let amount = 0;
  for (let page = 1; ; page++) {
    const m = await productMatrix(c.f, page, "amount", CHUNK);
    for (const r of m.rows) {
      addRow(ws, cols, [r.code, r.name, ...channels.flatMap((ch) => [r.byChannel[ch.id]?.qty ?? 0, r.byChannel[ch.id]?.amount ?? 0]), r.qty, r.amount, r.customers]);
      qty += r.qty;
      amount += r.amount;
    }
    if (page >= m.pages) break;
  }
  totalRow(ws, ["Нийт", "", ...channels.flatMap(() => ["", ""]), qty, amount, ""]);
  ws.commit();
}

async function customerReport(c: Ctx) {
  const cols: Col[] = [
    { header: "Харилцагч", width: 34 },
    { header: "Код", width: 14, kind: "text" },
    { header: "Хаяг", width: 36 },
    { header: "Суваг", width: 16 },
    { header: "Ангиллын эх сурвалж", width: 16 },
    { header: "Падаан", width: 10, kind: "int" },
    { header: "Бүтээгдэхүүний төрөл", width: 14, kind: "int" },
    { header: "Ширхэг", width: 14, kind: "qty" },
    { header: "Мөрийн дүн", width: 18, kind: "amount" },
    { header: "Сүүлд авсан", width: 14, kind: "text" },
  ];
  const ws = sheet(c, "Харилцагч", EXPORT_TYPES.customers, cols);
  for (let page = 1; ; page++) {
    const r = await salesByCustomer(c.f, page, "amount", CHUNK);
    for (const x of r.rows) addRow(ws, cols, [x.name, x.code, x.address, x.channel, SOURCE_LABELS[x.source], x.invoices, x.products, x.qty, x.amount, x.lastDate]);
    if (page >= r.pages) break;
  }
  ws.commit();
}

async function invoiceReport(c: Ctx) {
  const cols: Col[] = [
    { header: "Огноо", width: 12, kind: "text" },
    { header: "Падааны дугаар", width: 16, kind: "text" },
    { header: "Ачилт", width: 12, kind: "text" },
    { header: "Салбар", width: 16 },
    { header: "Харилцагч", width: 30 },
    { header: "Харилцагчийн код", width: 14, kind: "text" },
    { header: "Захиалга авсан ХТ", width: 22 },
    { header: "Борлуулагч (хүргэлт)", width: 22 },
    { header: "Суваг", width: 14 },
    { header: "Ангиллын эх сурвалж", width: 14 },
    { header: "Төлбөр", width: 12 },
    { header: "Төлөв", width: 12 },
    { header: "Захиалгын дүн", width: 16, kind: "amount" },
    { header: "Хүргэсэн дүн", width: 16, kind: "amount" },
    { header: "Буцаалт", width: 14, kind: "amount" },
    { header: "Падааны дүн", width: 16, kind: "amount" },
    { header: "Падааны ширхэг", width: 12, kind: "qty" },
    { header: "Дэлгэрэнгүй", width: 12 },
  ];
  const ws = sheet(c, "Падаан", EXPORT_TYPES.invoices, cols);
  for (let page = 1; ; page++) {
    const r = await invoiceList(c.f, page, CHUNK);
    for (const x of r.rows)
      addRow(ws, cols, [x.orderDate, x.invoiceNumber, x.shipment, x.branch, x.customer, x.customerCode, x.orderTaker, x.deliveryPerson, x.channel, SOURCE_LABELS[x.source as ChannelSource], x.paymentMethod, x.status, x.orderAmount, x.deliveredAmount, x.returnAmount, x.invoiceAmount, x.invoiceQty, x.detailStatus === "DONE" ? "Татсан" : x.detailStatus === "FAILED" ? "Алдаатай" : "Хүлээгдэж буй"]);
    if (page >= r.pages) break;
  }
  ws.commit();
}

async function detailReport(c: Ctx) {
  const cx = await analyticsContext(c.f);
  const where = orderWhere(cx, true);
  const channels = await channelList();
  const cols: Col[] = [
    { header: "Огноо", width: 12, kind: "text" },
    { header: "Падааны дугаар", width: 16, kind: "text" },
    { header: "Харилцагч", width: 30 },
    { header: "Харилцагчийн код", width: 14, kind: "text" },
    { header: "Захиалга авсан ХТ", width: 22 },
    { header: "Борлуулагч (хүргэлт)", width: 22 },
    { header: "Суваг", width: 14 },
    { header: "Мөр", width: 6, kind: "int" },
    { header: "Бүтээгдэхүүний код", width: 14, kind: "text" },
    { header: "Баркод", width: 16, kind: "text" },
    { header: "Бүтээгдэхүүн", width: 34 },
    { header: "Савлагаа", width: 10, kind: "qty" },
    { header: "Хайрцаг", width: 10, kind: "qty" },
    { header: "Задгай", width: 10, kind: "qty" },
    { header: "Нийт ширхэг", width: 12, kind: "qty" },
    { header: "Нэгжийн үнэ", width: 14, kind: "amount" },
    { header: "Дүн", width: 16, kind: "amount" },
  ];
  const ws = sheet(c, "Дэлгэрэнгүй", EXPORT_TYPES.details, cols);
  for (let offset = 0; ; offset += CHUNK) {
    const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT o.orderDate, o.invoiceNumber, c.name AS customer, c.code AS customerCode, et.name AS orderTaker, ed.name AS deliveryPerson, ${cx.ch} AS ch,
        i.lineNo, p.code, p.barcode, p.name, i.packageSize, i.boxQty, i.looseQty, i.totalQty, i.unitPrice, i.lineTotal
      ${FROM_ITEMS} LEFT JOIN btgt_employees et ON et.id = o.orderTakerId LEFT JOIN btgt_employees ed ON ed.id = o.deliveryPersonId
      ${where} ORDER BY o.orderDate, o.id, i.lineNo LIMIT ${CHUNK} OFFSET ${offset}`;
    for (const r of rows)
      addRow(ws, cols, [r.orderDate, r.invoiceNumber ?? "", r.customer ?? "", r.customerCode ?? "", r.orderTaker ?? "", r.deliveryPerson ?? "", channels.find((ch) => ch.id === r.ch)?.name ?? "Ангилаагүй", r.lineNo, r.code, r.barcode ?? "", r.name, r.packageSize, r.boxQty, r.looseQty, r.totalQty, r.unitPrice, r.lineTotal]);
    if (rows.length < CHUNK) break;
  }
  ws.commit();
}

/**
 * Customer × product matrix. A: №, B: store, C: address, D: store code,
 * E: number of product types bought, F: channel, G: representative, then one
 * column per product (top products by amount in the selection). Zero means
 * "no recorded purchase in the period" — NOT zero stock.
 */
async function matrixReport(c: Ctx, measure: "qty" | "amount") {
  const cx = await analyticsContext(c.f);
  const where = orderWhere(cx, true);
  const channels = await channelList();
  const products = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT p.id, p.code, p.name, SUM(i.lineTotal) AS amount ${FROM_ITEMS} ${where} GROUP BY p.id, p.code, p.name ORDER BY amount DESC, p.code LIMIT ${MAX_MATRIX_PRODUCTS}`;
  products.sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const pIndex = new Map(products.map((p, i) => [String(p.id), i]));
  const cols: Col[] = [
    { header: "Дугаар", width: 8, kind: "int" },
    { header: "Дэлгүүрийн нэр", width: 32 },
    { header: "Хаяг", width: 34 },
    { header: "Дэлгүүрийн код", width: 14, kind: "text" },
    { header: "Худалдан авсан бүтээгдэхүүний төрлийн тоо", width: 16, kind: "int" },
    { header: "Борлуулалтын суваг", width: 16 },
    { header: "Худалдааны төлөөлөгч", width: 24 },
    ...products.map((p): Col => ({ header: `${p.code} ${p.name}`.slice(0, 80), width: 14, kind: measure === "qty" ? "qty" : "amount" })),
  ];
  const title = `${EXPORT_TYPES.matrix} (${measure === "qty" ? "ширхэг" : "борлуулалтын дүн"})`;
  const ws = sheet(c, "Матриц", title, cols);
  const measureSql = measure === "qty" ? Prisma.sql`SUM(i.totalQty)` : Prisma.sql`SUM(i.lineTotal)`;
  let n = 0;
  for (let offset = 0; ; offset += CHUNK) {
    const customers = await prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT c.id, c.name, c.address, c.code, COUNT(DISTINCT i.productId) AS products, MAX(${cx.ch}) AS ch, COUNT(DISTINCT ${cx.ch}) AS chn,
        MAX(et.name) AS rep, COUNT(DISTINCT o.orderTakerId) AS repn
      ${FROM_ITEMS} LEFT JOIN btgt_employees et ON et.id = o.orderTakerId ${where}
      GROUP BY c.id, c.name, c.address, c.code ORDER BY c.name, c.id LIMIT ${CHUNK} OFFSET ${offset}`;
    if (!customers.length) break;
    const ids = customers.map((r) => r.id).filter((x): x is string => typeof x === "string");
    const cells = ids.length && products.length
      ? await prisma.$queryRaw<Record<string, unknown>[]>`
          SELECT o.customerId AS cid, i.productId AS pid, ${measureSql} AS v ${FROM_ITEMS} ${where} AND o.customerId IN (${Prisma.join(ids)}) GROUP BY cid, pid`
      : [];
    const byCustomer = new Map<string, number[]>();
    for (const cell of cells) {
      const idx = pIndex.get(String(cell.pid));
      if (idx === undefined) continue;
      const arr = byCustomer.get(String(cell.cid)) ?? new Array(products.length).fill(0);
      arr[idx] = num(cell.v);
      byCustomer.set(String(cell.cid), arr);
    }
    for (const r of customers) {
      n++;
      const values = byCustomer.get(String(r.id)) ?? new Array(products.length).fill(0);
      addRow(ws, cols, [
        n,
        r.name ?? "Тодорхойгүй",
        r.address ?? "",
        r.code ?? "",
        r.products,
        num(r.chn) > 1 ? "Олон суваг" : (channels.find((ch) => ch.id === r.ch)?.name ?? "Ангилаагүй"),
        num(r.repn) > 1 ? `${r.rep ?? ""} (+${num(r.repn) - 1})` : (r.rep ?? ""),
        ...values,
      ]);
    }
    if (customers.length < CHUNK) break;
  }
  const note = ws.addRow(["0 = тухайн хугацаанд бүртгэгдсэн худалдан авалт байхгүй (дэлгүүрийн үлдэгдэл биш)."]);
  note.font = { italic: true };
  note.commit();
  if (products.length >= MAX_MATRIX_PRODUCTS) ws.addRow([`Зөвхөн эхний ${MAX_MATRIX_PRODUCTS} бүтээгдэхүүн (дүнгээр). Бүтээгдэхүүнээр шүүж нарийсгана уу.`]).commit();
  ws.commit();
}

/** Build the workbook into a web ReadableStream (Node.js runtime). */
export async function exportStream(type: ExportType, f: SalesFilters, opts: { measure?: "qty" | "amount" } = {}): Promise<ReadableStream<Uint8Array>> {
  const pass = new PassThrough();
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: pass, useStyles: true, useSharedStrings: false });
  wb.creator = "Mixel To-Do";
  wb.created = new Date();
  const [s, n, active] = await Promise.all([
    salesSummary(f),
    names(f),
    prisma.btgtSyncJob.findFirst({ where: { status: { in: ["PENDING", "RUNNING"] } }, select: { id: true } }),
  ]);
  const completeness = `Өгөгдлийн бүрэн байдал: ${s.completeness}% падааны дэлгэрэнгүй татагдсан${s.failed ? `, ${s.failed} алдаатай` : ""}${active ? " · Таталт явагдаж байна — тайлан бүрэн биш байж болно" : ""}`;
  const c: Ctx = { wb, f, filterText: filterLines(f, n), completeness };
  const work = async () => {
    if (type === "summary") await summaryReport(c);
    else if (type === "channels") await channelReport(c);
    else if (type === "reps") await repReport(c);
    else if (type === "products") await productReport(c);
    else if (type === "customers") await customerReport(c);
    else if (type === "invoices") await invoiceReport(c);
    else if (type === "details") await detailReport(c);
    else await matrixReport(c, opts.measure ?? "qty");
    await wb.commit();
  };
  work().catch((e) => {
    console.error("[btgt-export]", e instanceof Error ? e.message : e);
    pass.destroy(e instanceof Error ? e : new Error(String(e)));
  });
  return Readable.toWeb(pass) as ReadableStream<Uint8Array>;
}

/** Whole workbook in memory (tests and small CLI use). */
export async function exportBuffer(type: ExportType, f: SalesFilters, opts: { measure?: "qty" | "amount" } = {}): Promise<Buffer> {
  const stream = await exportStream(type, f, opts);
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
