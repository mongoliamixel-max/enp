// Sales analytics, Excel exports and BTGT permissions on synchronised fixture data.
import { beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import ExcelJS from "exceljs";
import { prisma } from "@/server/db";
import { org, resetDb } from "./helpers";
import type { BtgtSource } from "@/server/btgt/client";
import { createSyncJob, runSyncBatch } from "@/server/btgt/sync";
import { reclassifyOrders } from "@/server/btgt/classify";
import { invoiceList, parseFilters, productMatrix, salesByChannel, salesByCustomer, salesByRep, salesSummary } from "@/server/btgt/analytics";
import { exportBuffer, safeText } from "@/server/btgt/export";
import { btgtCan, BTGT_PERMISSIONS } from "@/server/btgt/permissions";

const fx = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures/btgt", name), "utf8");
const NOW = new Date("2026-12-23T04:00:00Z");

class FakeSource implements BtgtSource {
  requests = 0;
  async shipmentList() {
    this.requests++;
    return fx("closed-order-list.html");
  }
  async page(p: string) {
    this.requests++;
    if (/ShopClosedOrderList\/5001/.test(p)) return fx("shop-closed-order-list.html");
    if (/ShopClosedOrderList/.test(p)) return "<html><body><table><tr><th>Падаан</th></tr></table></body></html>";
    // The second invoice gets a formula-like product name (injection test).
    if (!/900002/.test(p)) return fx("invoice.html");
    return fx("invoice.html")
      .replace(/<td>Жишээ шоколад<\/td><td>P-1006<\/td>/g, "<td>=HYPERLINK(&quot;x&quot;)</td><td>P-2006</td>")
      .replace("ТЕСТ-000123", "ТЕСТ-000124");
  }
}

async function seed() {
  await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
  const src = new FakeSource();
  for (let i = 0; i < 10; i++) {
    const r = await runSyncBatch({ source: src, maxRequests: 50, now: NOW });
    if (r.jobStatus !== "RUNNING") break;
  }
  const zone = await prisma.btgtSalesChannel.findUniqueOrThrow({ where: { code: "ZONE" } });
  const chain = await prisma.btgtSalesChannel.findUniqueOrThrow({ where: { code: "CHAIN" } });
  const rep = await prisma.btgtEmployee.findFirstOrThrow({ where: { name: "Тест ХТ" } });
  const chainCustomer = await prisma.btgtCustomer.findFirstOrThrow({ where: { code: "C-002" } });
  await prisma.btgtEmployeeAssignment.create({ data: { btgtEmployeeId: rep.id, channelId: zone.id, startDate: "2026-01-01" } });
  await prisma.btgtCustomerAssignment.create({ data: { customerId: chainCustomer.id, channelId: chain.id, startDate: "2026-12-01" } });
  await reclassifyOrders();
  return { zone, chain };
}

const F = (extra: Record<string, string> = {}) => parseFilters({ from: "2026-12-01", to: "2026-12-23", ...extra }, "AUTO");

describe("Борлуулалтын шинжилгээ", () => {
  beforeEach(resetDb);

  it("includes all imported dates by default and supports one-sided date filters", async () => {
    await seed();
    const all = parseFilters({});
    expect(all).toMatchObject({ from: "", to: "" });
    expect((await salesSummary(all)).invoices).toBe(2);
    expect((await salesSummary(parseFilters({ to: "2025-12-31" }))).invoices).toBe(0);
    expect((await salesSummary(parseFilters({ from: "2027-01-01" }))).invoices).toBe(0);
  });

  it("ерөнхий үзүүлэлт: тусдаа дүнгүүд, цэвэр борлуулалт, бүрэн байдал", async () => {
    await seed();
    const s = await salesSummary(F());
    expect(s).toMatchObject({ invoices: 2, customers: 2, orderAmount: 152400, deliveredAmount: 147400, returnAmount: 5000, netSales: 142400, products: 7, qty: 28, lineAmount: 204800, completeness: 100 });
  });

  it("сувгаар: харилцагчийн суваг → ХТ-ийн суваг (AUTO), горим солигдоно", async () => {
    const { zone, chain } = await seed();
    const auto = await salesByChannel(F());
    expect(auto.find((c) => c.id === chain.id)).toMatchObject({ invoices: 1, qty: 14, amount: 102400 });
    expect(auto.find((c) => c.id === zone.id)).toMatchObject({ invoices: 1, qty: 14 });
    const rep = await salesByChannel(F({ mode: "REPRESENTATIVE" }));
    expect(rep.find((c) => c.id === zone.id)?.invoices).toBe(2);
    const cust = await salesByChannel(F({ mode: "CUSTOMER" }));
    expect(cust.find((c) => c.code === "UNCLASSIFIED")?.invoices).toBe(1);
    expect(cust.find((c) => c.id === chain.id)?.invoices).toBe(1);
  });

  it("бүтээгдэхүүн-сувгийн матриц ба шүүлтүүр", async () => {
    const { zone, chain } = await seed();
    const m = await productMatrix(F());
    expect(m.total).toBe(7);
    const water = m.rows.find((r) => r.code === "P-1004")!;
    expect(water).toMatchObject({ qty: 8, amount: 33600, customers: 2 });
    expect(water.byChannel[zone.id]).toEqual({ qty: 4, amount: 16800 });
    expect(water.byChannel[chain.id]).toEqual({ qty: 4, amount: 16800 });
    expect((await productMatrix(F({ productCode: "P-1001" }))).total).toBe(1);
    expect((await productMatrix(F({ channelId: chain.id }))).rows.find((r) => r.code === "P-1004")?.qty).toBe(4);
    // a filter that matches nothing
    expect((await productMatrix(F({ customer: "байхгүй%_" }))).total).toBe(0);
  });

  it("ХТ, харилцагч, падааны жагсаалт", async () => {
    await seed();
    const reps = await salesByRep(F());
    expect(reps).toHaveLength(1);
    expect(reps[0]).toMatchObject({ name: "Тест ХТ", channel: "Бүс", invoices: 2, customers: 2 });
    const cust = await salesByCustomer(F());
    expect(cust.total).toBe(2);
    expect(cust.rows.find((r) => r.code === "C-002")).toMatchObject({ channel: "Сүлжээ", source: "CUSTOMER" });
    expect(cust.rows.find((r) => r.code === "C-001")).toMatchObject({ channel: "Бүс", source: "REPRESENTATIVE" });
    const inv = await invoiceList(F({ invoice: "000124" }));
    expect(inv.total).toBe(1);
    expect(inv.rows[0]).toMatchObject({ customer: "Тест сүлжээ дэлгүүр", orderTaker: "Тест ХТ", deliveryPerson: "Тест Борлуулагч", orderAmount: 50000, deliveredAmount: 45000, returnAmount: 5000 });
    expect((await invoiceList(F({ from: "2026-11-01", to: "2026-11-30" }))).total).toBe(0);
  });
});

describe("Excel тайлан", () => {
  beforeEach(resetDb);

  async function read(buf: Buffer) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    return wb;
  }

  it("бүх 8 төрөл нээгддэг XLSX үүсгэнэ", async () => {
    await seed();
    for (const type of ["summary", "channels", "reps", "products", "customers", "invoices", "details", "matrix"] as const) {
      const wb = await read(await exportBuffer(type, F()));
      expect(wb.worksheets.length, type).toBeGreaterThan(0);
      expect(String(wb.worksheets[0].getCell("A3").value), type).toContain("2026-12-01");
    }
  });

  it("матриц: A-G багана, бүтээгдэхүүн бүр багана, код текст, тоо тоогоор, 0 = худалдан аваагүй", async () => {
    await seed();
    const ws = (await read(await exportBuffer("matrix", F()))).worksheets[0];
    const header = (ws.getRow(5).values as unknown[]).slice(1);
    expect(header.slice(0, 7)).toEqual(["Дугаар", "Дэлгүүрийн нэр", "Хаяг", "Дэлгүүрийн код", "Худалдан авсан бүтээгдэхүүний төрлийн тоо", "Борлуулалтын суваг", "Худалдааны төлөөлөгч"]);
    expect(header).toHaveLength(7 + 7);
    const rows = [6, 7].map((r) => (ws.getRow(r).values as unknown[]).slice(1));
    const chainStore = rows.find((r) => r[3] === "C-002")!;
    expect(typeof chainStore[3]).toBe("string");
    expect(chainStore[5]).toBe("Сүлжээ");
    expect(chainStore.slice(7).every((v) => typeof v === "number")).toBe(true);
    const store1 = rows.find((r) => r[3] === "C-001")!;
    // store 1 never bought the formula-named product of invoice 2
    expect(store1.slice(7)).toContain(0);
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 5 });
  });

  it("томьёо оруулахаас хамгаална", async () => {
    expect(safeText("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(safeText("+1")).toBe("'+1");
    expect(safeText("@cmd")).toBe("'@cmd");
    expect(safeText("Энгийн")).toBe("Энгийн");
    await seed();
    const ws = (await read(await exportBuffer("products", F()))).worksheets[0];
    const names: string[] = [];
    ws.eachRow((row, n) => {
      if (n > 5) names.push(String(row.getCell(2).value));
    });
    expect(names.some((n) => n.startsWith("'=HYPERLINK"))).toBe(true);
    ws.eachRow((row) => row.eachCell((cell) => expect(cell.type).not.toBe(ExcelJS.ValueType.Formula)));
  });
});

describe("BTGT эрх", () => {
  beforeEach(resetDb);

  it("зөвхөн системийн админ; менежер, ажилтан эрхгүй", async () => {
    const o = await org();
    for (const p of BTGT_PERMISSIONS) {
      expect(btgtCan(o.admin, p)).toBe(true);
      expect(btgtCan(o.mgr, p)).toBe(false);
      expect(btgtCan(o.e1, p)).toBe(false);
      expect(btgtCan(null, p)).toBe(false);
    }
  });
});
