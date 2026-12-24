import { numericKeys, orderColumns, orderKeys, type CustomerOrder } from "./customer-orders";

// Use the visible snapshot so an upstream change cannot alter a filtered download.
export async function liveWorkbook(rows: CustomerOrder[]) {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Захиалга", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = orderKeys.map(key => ({ header: orderColumns[key], key, width: key === "customer" ? 36 : 22 }));
  for (const row of rows) {
    sheet.addRow(orderKeys.map(key => {
      const text = row[key];
      if (numericKeys.has(key) && text && Number.isFinite(Number(text))) return Number(text);
      return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
    }));
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: orderKeys.length } };
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF115E59" } };
  for (const key of numericKeys) sheet.getColumn(key).numFmt = "#,##0.##";
  return book.xlsx.writeBuffer();
}
