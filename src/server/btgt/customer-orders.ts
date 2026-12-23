import { load } from "cheerio";
import { orderColumns, orderKeys, numericKeys, type CustomerOrder } from "@/lib/customer-orders";
import { parseAmount } from "./numbers";
import { BtgtParseError } from "./parse";

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

export function customerOrderForm(html: string) {
  const $ = load(html);
  const form = $("input[name=searchdate]").first().closest("form");
  const value = (name: string) => form.find(`input[name="${name}"]`).attr("value") ?? "";
  const managers = form.find('select[name="manager[]"] option:selected').map((_, el) => $(el).attr("value")).get();
  if (!form.length || !value("searchdate2") || !managers.length) throw new BtgtParseError("GPS.mn хайлтын талбар өөрчлөгдсөн байна.");
  return { searchdate: value("searchdate"), searchdate2: value("searchdate2"), "manager[]": managers,
    searchRD: "", searchNo: "", huviarlalt: "0", devList: value("devList"), search: "Хайх" };
}

export function parseCustomerOrders(html: string): CustomerOrder[] {
  const $ = load(html);
  const rows = $("table#ordersList").first().find("tr");
  const headers = rows.first().children("th").map((_, el) => clean($(el).text())).get();
  const indexes = orderKeys.map(k => headers.indexOf(orderColumns[k]));
  if (indexes.includes(-1)) throw new BtgtParseError("GPS.mn захиалгын хүснэгтийн багана таарахгүй байна.");
  const result: CustomerOrder[] = [];
  rows.slice(1).each((_, tr) => {
    const cells = $(tr).children("td");
    if (!cells.length || cells.is("[colspan]")) return;
    if (cells.length <= Math.max(...indexes)) throw new BtgtParseError("Захиалгын мөр дутуу байна.");
    const row = {} as CustomerOrder;
    for (const [i, key] of orderKeys.entries()) {
      const text = clean(cells.eq(indexes[i]).clone().find("script,style,button,select").remove().end().text());
      row[key] = numericKeys.has(key) ? parseAmount(text) ?? text : text;
    }
    result.push(row);
  });
  return result;
}
