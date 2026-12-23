import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { CookieJar } from "tough-cookie";
import { readOrderRange, filterOrders, orderColumns, orderKeys } from "@/lib/customer-orders";
import { liveWorkbook } from "@/lib/customer-orders-excel";
import { parseCustomerOrders } from "@/server/btgt/customer-orders";
import { BtgtBodyTooLarge } from "@/server/btgt/http";
import { BtgtClient } from "@/server/btgt/client";
import { btgtEnv } from "@/server/btgt/config";
import { CUSTOMER_ORDERS_PATH, safeUrl } from "@/server/btgt/urls";

const page = (day: string) => `<form><input name=searchdate value="${day}"><input name=searchdate2 value="${day}">
<select multiple name="manager[]"><option selected value="123">Example</option></select>
<input type=hidden name="devList" value="123,456"></form>
<table id=ordersList><tr><th>#</th>${orderKeys.map(k => '<th>'+orderColumns[k]+'</th>').join('')}<th>Устгах</th></tr>
<tr><td>1</td><td>${day}</td><td>001</td><td><a href="/x">=Test</a></td><td>A</td><td>B</td><td>Cash</td><td>Retail</td><td>OK</td><td>2</td><td>12,300</td><td>-</td><td>0</td><td>Delete</td></tr>
<tr><td colspan="14">Total</td></tr></table>`;

describe("GPS live orders", () => {
  it("signals oversize for streamed HTML without a Content-Length", async () => {
    const client = new BtgtClient({ ...btgtEnv(), delayMs: 0 }, async () =>
      new Response(new Uint8Array(8 * 1024 * 1024 + 1)), new CookieJar(), false);
    await expect(client.http.request(CUSTOMER_ORDERS_PATH)).rejects.toBeInstanceOf(BtgtBodyTooLarge);
  });

  it("splits oversized responses and reads each calendar date exactly once", async () => {
    const dates: string[] = [];
    const rows = await readOrderRange("2026-09-01", "2026-12-23", async (from, to) => {
      if (Date.parse(to) - Date.parse(from) >= 7 * 86400000) return null;
      for (let d = Date.parse(from); d <= Date.parse(to); d += 86400000) dates.push(new Date(d).toISOString().slice(0, 10));
      return parseCustomerOrders(page(from));
    }, () => {});
    expect(rows).toHaveLength(17);
    expect(dates).toHaveLength(114);
    expect(new Set(dates).size).toBe(114);
    expect(dates.sort()[0]).toBe("2026-09-01");
    expect(dates.at(-1)).toBe("2026-12-23");
    await expect(readOrderRange("2026-10-01", "2026-10-01", async () => null, () => {})).rejects.toThrow("2026-10-01");
  });

  it("sends only the approved date search and rejects a changed endpoint", async () => {
    const calls: string[] = [];
    const client = new BtgtClient({ ...btgtEnv(), delayMs: 0 }, async (url, init) => {
      calls.push(url);
      if (init.method === "POST") {
        const fields = new URLSearchParams(String(init.body));
        expect(fields.get("searchdate")).toBe("2026-12-20");
        expect(fields.get("manager[]")).toBe("123");
        return new Response(page("2026-12-20"));
      }
      return new Response(page("2026-12-23"));
    }, new CookieJar(), false);
    const rows = await client.customerOrders("2026-12-20", "2026-12-20");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "001", customer: "=Test", amount: "12300" });
    expect(calls).toEqual(Array(2).fill("https://app.gps.mn" + CUSTOMER_ORDERS_PATH));
    expect(() => safeUrl(CUSTOMER_ORDERS_PATH + "/delete")).toThrow();
    await expect(client.http.request(CUSTOMER_ORDERS_PATH, { method: "POST", form: { update: "1" } })).rejects.toThrow();
    expect(calls).toHaveLength(2);
  });

  it("exports all filtered rows with numeric amounts and safe customer names", async () => {
    const [row] = parseCustomerOrders(page("2026-12-23"));
    const selected = filterOrders([...Array(51).fill(row), { ...row, rep: "Z" }], "001", { rep: "A", delivery: "B" });
    expect(selected).toHaveLength(51);
    expect(filterOrders(selected, "", {}, "12300")).toHaveLength(51);
    expect(filterOrders(selected, "", {}, "12301")).toHaveLength(0);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await liveWorkbook(selected));
    const sheet = book.worksheets[0];
    expect(sheet.rowCount).toBe(52);
    expect(sheet.getCell("B2").value).toBe("001");
    expect(sheet.getCell("C2").value).toBe("'=Test");
    expect(sheet.getCell("J52").value).toBe(12300);
    expect(sheet.autoFilter).toBe("A1:L52");
  });
});
