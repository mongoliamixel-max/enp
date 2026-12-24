export const orderColumns = {
  date: "Захиалсан огноо", code: "Код", customer: "Харилцагчийн нэр", rep: "Захиалга авсан ХТ",
  delivery: "Түгээгч", payment: "Т.хэлбэр", type: "Төрөл", waiting: "Хүлээлт",
  qty: "Тоо", amount: "Захиалгын дүн", delivered: "Хүргэлт дүн", debt: "Харилцагчийн авлага",
};
export type OrderColumn = keyof typeof orderColumns;
export const orderKeys = Object.keys(orderColumns) as OrderColumn[];
export const numericKeys = new Set<OrderColumn>(["qty", "amount", "delivered", "debt"]);
export type CustomerOrder = Record<OrderColumn, string>;

export const facets = ["rep", "delivery", "payment", "type", "waiting"] as const;
export type OrderFilters = Partial<Record<(typeof facets)[number], string>>;
export function filterOrders(rows: CustomerOrder[], search: string, filters: OrderFilters, minimum = "") {
  const q = search.trim().toLowerCase();
  return rows.filter(row => (!q || [row.customer, row.code].some(v => v.toLowerCase().includes(q))) &&
    (!minimum || Number(row.amount) >= Number(minimum)) &&
    facets.every(key => !filters[key] || row[key] === filters[key]));
}

// Inclusive UTC calendar windows. Keep the smaller size after a dense period.
export async function readOrderRange(
  from: string, to: string,
  read: (start: string, end: string) => Promise<CustomerOrder[] | null>,
  progress: (start: string, count: number) => void,
) {
  const day = 86400000;
  const first = Date.parse(from);
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const rows: CustomerOrder[] = [];
  let width = 14;
  let end = Date.parse(to);
  if (!Number.isFinite(first) || !Number.isFinite(end) || first > end) throw new Error("Огноогоо шалгана уу.");
  while (end >= first) {
    const start = Math.max(first, end - (width - 1) * day);
    const part = await read(date(start), date(end));
    if (part === null) {
      if (start === end) throw new Error(date(start) + " өдрийн мэдээлэл дангаараа хэт том байна.");
      width = Math.ceil(((end - start) / day + 1) / 2);
      continue;
    }
    for (const row of part) rows.push(row);
    progress(date(start), rows.length);
    end = start - day;
  }
  return rows;
}
