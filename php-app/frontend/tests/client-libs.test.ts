// Ports of the client-side parts of the original tests/notify-links.test.ts and
// tests/btgt-live-orders.test.ts (server parts are covered by PHPUnit).
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { safeAppPath, safeNext, linkFor } from "@/lib/notify-links";
import { filterOrders, orderKeys, readOrderRange, type CustomerOrder } from "@/lib/customer-orders";
import { liveWorkbook } from "@/lib/customer-orders-excel";
import { activeFilterCount, filterQuery, type SalesFilters } from "@/app/management/sales-analytics/filters";
import { intSetting, jsonList } from "@/lib/settings";

describe("safeAppPath / safeNext (open redirect)", () => {
  it("зөвхөн апп доторх мэдэгдэж буй замууд", () => {
    for (const ok of ["/", "/tasks", "/tasks/abc-123", "/requests?tab=inbox", "/notifications", "/account/password", "/management/notifications"]) {
      expect(safeAppPath(ok), ok).toBe(ok);
    }
    for (const bad of [
      "https://evil.example.com",
      "//evil.example.com",
      "/\\evil.example.com",
      "/%2F%2Fevil.example.com",
      "/%5cevil",
      "javascript:alert(1)",
      "/tasks/../../etc",
      "/unknown",
      "/tasks?next=https://evil.example.com",
      "/tasks\n/x",
      "/tasks\u0000",
      "",
      null,
      undefined,
    ]) {
      expect(safeAppPath(bad as string), String(bad)).toBeNull();
    }
    expect(safeNext("https://evil.example.com")).toBe("/");
    expect(safeNext("/tasks/abc")).toBe("/tasks/abc");
  });

  it("үйл явдлын анхдагч холбоос бодит хуудас руу", () => {
    expect(linkFor("TASK_ASSIGNED", "TASK", "abc")).toBe("/tasks/abc");
    expect(linkFor("REQUEST_NEW", "REQUEST", "r1")).toBe("/requests?tab=inbox");
    expect(linkFor("REQUEST_APPROVED", "REQUEST", "r1")).toBe("/requests?tab=mine");
    expect(linkFor("TASK_ASSIGNED", "TASK", "../x")).toBe("/tasks");
    expect(linkFor("MANUAL")).toBe("/notifications");
  });
});

const row = (): CustomerOrder => {
  const values = ["2026-12-23", "001", "=Test", "A", "B", "Cash", "Retail", "OK", "2", "12300", "", "0"];
  return Object.fromEntries(orderKeys.map((k, i) => [k, values[i] ?? ""])) as CustomerOrder;
};

describe("GPS live orders (client)", () => {
  it("splits oversized responses and reads each calendar date exactly once", async () => {
    const dates: string[] = [];
    const rows = await readOrderRange(
      "2026-09-01",
      "2026-12-23",
      async (from, to) => {
        if (Date.parse(to) - Date.parse(from) >= 7 * 86400000) return null;
        for (let d = Date.parse(from); d <= Date.parse(to); d += 86400000) dates.push(new Date(d).toISOString().slice(0, 10));
        return [{ ...row(), date: from }];
      },
      () => {},
    );
    expect(rows).toHaveLength(17);
    expect(dates).toHaveLength(114);
    expect(new Set(dates).size).toBe(114);
    expect(dates.sort()[0]).toBe("2026-09-01");
    expect(dates.at(-1)).toBe("2026-12-23");
    await expect(readOrderRange("2026-10-01", "2026-10-01", async () => null, () => {})).rejects.toThrow("2026-10-01");
  });

  it("exports all filtered rows with numeric amounts and safe customer names", async () => {
    const r = row();
    const selected = filterOrders([...Array(51).fill(r), { ...r, rep: "Z" }], "001", { rep: "A", delivery: "B" });
    expect(selected).toHaveLength(51);
    expect(filterOrders(selected, "", {}, "12300")).toHaveLength(51);
    expect(filterOrders(selected, "", {}, "12301")).toHaveLength(0);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await liveWorkbook(selected)) as ArrayBuffer);
    const sheet = book.worksheets[0];
    expect(sheet.rowCount).toBe(52);
    expect(sheet.getCell("B2").value).toBe("001");
    expect(sheet.getCell("C2").value).toBe("'=Test");
    expect(sheet.getCell("J52").value).toBe(12300);
    expect(sheet.autoFilter).toBe("A1:L52");
  });
});

describe("sales analytics filters and settings helpers", () => {
  const f = { from: "2026-12-01", to: "", mode: "AUTO", departmentId: "", channelId: "c1", repId: "", deliveryId: "", customer: "", customerId: "", product: "", productCode: "", productId: "", brand: "", branch: "", payment: "", shipment: "", invoice: "", status: "" } satisfies SalesFilters;
  it("filterQuery keeps only set values; mode is not counted as a filter", () => {
    expect(filterQuery(f, { tab: "products", page: 2, empty: "" })).toBe("from=2026-12-01&mode=AUTO&channelId=c1&tab=products&page=2");
    expect(activeFilterCount(f)).toBe(2);
  });
  it("intSetting / jsonList", () => {
    expect(intSetting("500", 60, 10, 240)).toBe(240);
    expect(intSetting("x", 60, 10, 240)).toBe(60);
    expect(jsonList('["2026-12-29",1,"2027-01-01"]')).toEqual(["2026-12-29", "2027-01-01"]);
    expect(jsonList("{bad")).toEqual([]);
  });
});
