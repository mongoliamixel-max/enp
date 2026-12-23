// HTML parsers for the three verified BTGT levels:
//   ClosedOrderList (table#closeList)  -> shipments
//   ShopClosedOrderList                -> customer orders of one shipment
//   ViewOrder (#print_area)            -> invoice header + canonical lines
//
// Columns are located by their HEADER TEXT (synonyms below), never by guessed
// positions, so a re-ordered table still parses. Only #print1x is used for
// invoice lines: #print2x and #print_pos are alternate print layouts of the
// same invoice and are never counted. Raw HTML is never stored or returned.
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import crypto from "crypto";
import { parseAmount, parseQty, sumDecimals, D } from "@/server/btgt/numbers";
import { toStoredPath } from "@/server/btgt/urls";
import type { BtgtEnv } from "@/server/btgt/config";
import { btgtEnv } from "@/server/btgt/config";

export class BtgtParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BtgtParseError";
  }
}

const clean = (s: string | undefined | null) => (s ?? "").replace(/[\s\u00a0]+/g, " ").trim();
const norm = (s: string) => clean(s).toLowerCase();

/** Upstream text -> stable key for people/customers identified only by name. */
export function nameKey(name: string): string {
  return norm(name).replace(/[«»"'.,]/g, "").slice(0, 180);
}

type ColumnSpec<K extends string> = Record<K, RegExp>;

/** Map field -> column index from a header row, first match wins, each column used once. */
function mapColumns<K extends string>(headers: string[], spec: ColumnSpec<K>): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  const used = new Set<number>();
  for (const key of Object.keys(spec) as K[]) {
    const idx = headers.findIndex((h, i) => !used.has(i) && spec[key].test(h));
    if (idx >= 0) {
      out[key] = idx;
      used.add(idx);
    }
  }
  return out;
}

function headerTexts($: cheerio.CheerioAPI, table: cheerio.Cheerio<AnyNode>): string[] {
  let row = table.find("thead tr").last();
  if (!row.length) row = table.find("tr").filter((_, tr) => $(tr).children("th").length > 0).first();
  return row.children("th,td").toArray().map((c) => norm($(c).text()));
}

function dataRows($: cheerio.CheerioAPI, table: cheerio.Cheerio<AnyNode>) {
  const body = table.find("tbody").length ? table.find("tbody tr") : table.find("tr");
  return body.toArray().filter((tr) => $(tr).children("td").length > 0 && $(tr).children("th").length === 0);
}

const cellText = ($: cheerio.CheerioAPI, cells: AnyNode[], i: number | undefined) => (i === undefined || !cells[i] ? "" : clean($(cells[i]).text()));

// ------------------------------------------------------------------ Level 1: shipments

export const SHIPMENT_LINK_TYPES = ["жагсаалт", "Падаан", "Падаан хураангуй", "Нэгтгэл А", "Нэгтгэл Б", "Тооцооны хуудас", "Буцаалт"] as const;

export type ShipmentLink = { type: string; path: string };

export type ParsedShipment = {
  externalId: string;
  sourceSalesId: string | null;
  salesperson: string | null;
  closedAt: Date | null;
  shipDate: string | null;
  orderAmount: string | null;
  ton: string | null;
  boxQty: string | null;
  productQty: string | null;
  deliveryAmount: string | null;
  branch: string | null;
  closingEmployee: string | null;
  vehicle: string | null;
  distributor: string | null;
  driver: string | null;
  locked: boolean | null;
  links: ShipmentLink[];
  /** Read-only customer-order list of this shipment (ShopClosedOrderList), if linked. */
  detailPath: string | null;
};

const SHIPMENT_COLUMNS = {
  orderAmount: /захиалгын дүн|нийт дүн|^дүн$/,
  deliveryAmount: /хүргэлт.*дүн|хүргэсэн дүн/,
  ton: /тонн|^тн$/,
  boxQty: /хайрцаг/,
  productQty: /ширхэг|тоо ширхэг|бүтээгдэхүүний тоо/,
  closingEmployee: /хаасан ажилтан|хаасан/,
  salesperson: /борлуулагч|худалдааны төлөөлөгч/,
  shipDate: /^огноо$|ачилтын огноо/,
  branch: /салбар|агуулах/,
  vehicle: /машин|тээврийн хэрэгсэл|улсын дугаар/,
  distributor: /дистрибьют|түгээгч/,
  driver: /жолооч/,
  locked: /түгжээ|гүйлгээ|төлөв/,
};

/** "2026-12-23 14:05[:10]" (Asia/Ulaanbaatar, UTC+8) -> Date. */
export function parseUbDateTime(v: string | undefined | null): Date | null {
  const m = clean(v).match(/^(\d{4})[-./](\d{2})[-./](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const [y, mo, d, h = "0", mi = "0", s = "0"] = m.slice(1);
  const t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) - 8 * 3600_000;
  return Number.isFinite(t) ? new Date(t) : null;
}

export function parseDay(v: string | undefined | null): string | null {
  const m = clean(v).match(/(\d{4})[-./](\d{2})[-./](\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function classifyLink(text: string, title: string, path: string): string {
  const t = `${clean(text)} ${clean(title)}`.toLowerCase();
  for (const type of [...SHIPMENT_LINK_TYPES].sort((a, b) => b.length - a.length)) {
    if (t.includes(type.toLowerCase())) return type;
  }
  if (/shopclosedorderlist/i.test(path)) return "жагсаалт";
  return "бусад";
}

export function parseShipmentList(html: string, env: BtgtEnv = btgtEnv()): ParsedShipment[] {
  const $ = cheerio.load(html);
  const table = $("table#closeList").first();
  if (!table.length) throw new BtgtParseError("Ачилтын жагсаалтын хүснэгт (table#closeList) олдсонгүй");
  const cols = mapColumns(headerTexts($, table), SHIPMENT_COLUMNS);
  const out: ParsedShipment[] = [];
  const seen = new Set<string>();
  for (const tr of dataRows($, table)) {
    const cells = $(tr).children("td").toArray();
    // The shipment id is the `arg` attribute of the first data cell (verified); rows without it are totals/separators.
    const first = $(cells[0]);
    const holder = first.is("[arg]") ? first : $(tr).find("td[arg]").first();
    const externalId = clean(holder.attr("arg"));
    if (!externalId || !/^[A-Za-z0-9_-]{1,64}$/.test(externalId) || seen.has(externalId)) continue;
    seen.add(externalId);
    const links: ShipmentLink[] = [];
    $(tr)
      .find("a[href]")
      .each((_, a) => {
        const path = toStoredPath($(a).attr("href"), env);
        if (!path) return; // mutation links (lock/unlock/delete...) and foreign hosts are dropped
        links.push({ type: classifyLink($(a).text(), $(a).attr("title") ?? "", path), path });
      });
    const detail = links.find((l) => /shopclosedorderlist/i.test(l.path)) ?? null;
    const lockedText = cellText($, cells, cols.locked).toLowerCase();
    const lockedAttr = $(tr).find("[lock], .locked, .unlock").length;
    out.push({
      externalId,
      sourceSalesId: clean(holder.attr("sid")) || null,
      salesperson: cellText($, cells, cols.salesperson) || null,
      closedAt: parseUbDateTime(holder.attr("closedate") ?? holder.attr("closeDate")),
      shipDate: parseDay(cellText($, cells, cols.shipDate)) ?? parseDay(holder.attr("closedate")),
      orderAmount: parseAmount(cellText($, cells, cols.orderAmount)),
      ton: parseAmount(cellText($, cells, cols.ton)),
      boxQty: parseAmount(cellText($, cells, cols.boxQty)),
      productQty: parseAmount(cellText($, cells, cols.productQty)),
      deliveryAmount: parseAmount(cellText($, cells, cols.deliveryAmount)),
      branch: cellText($, cells, cols.branch) || null,
      closingEmployee: cellText($, cells, cols.closingEmployee) || null,
      vehicle: cellText($, cells, cols.vehicle) || null,
      distributor: cellText($, cells, cols.distributor) || null,
      driver: cellText($, cells, cols.driver) || null,
      locked: lockedText ? /түгжсэн|түгжигдсэн|locked|хаалттай/.test(lockedText) : lockedAttr ? true : null,
      links,
      detailPath: detail?.path ?? null,
    });
  }
  return out;
}

// ------------------------------------------------------------------ Level 2: orders of a shipment

export type ParsedOrderRow = {
  externalId: string; // ViewOrder orderId
  orderDate: string | null; // from the ViewOrder link or the date column
  invoiceNumber: string | null;
  customerName: string | null;
  customerCode: string | null;
  customerId: string | null;
  orderTaker: string | null; // "Захиалга авсан ХТ"
  deliveryPerson: string | null; // "Борлуулагч" — a DIFFERENT role
  paymentMethod: string | null;
  orderAmount: string | null;
  deliveredAmount: string | null;
  returnAmount: string | null;
  status: string | null;
  viewPath: string;
};

// Order matters: the more specific header must be matched before "Борлуулагч".
const ORDER_COLUMNS = {
  orderTaker: /захиалга авсан|^хт$|худалдааны төлөөлөгч/,
  deliveryPerson: /борлуулагч|хүргэсэн ажилтан/,
  invoiceNumber: /падаан|баримт|нэхэмжлэх|^№ ?дугаар$/,
  customerCode: /харилцагчийн код|дэлгүүрийн код|^код$/,
  customerId: /харилцагчийн id|^id$/,
  customerName: /харилцагч|дэлгүүр|байгууллага|хэрэглэгч/,
  orderDate: /огноо/,
  paymentMethod: /төлбөр|төлөлт/,
  deliveredAmount: /хүргэсэн дүн|хүргэлтийн дүн|хүргэгдсэн/,
  returnAmount: /буцаалт|буцаасан/,
  orderAmount: /захиалгын дүн|^дүн$|нийт дүн/,
  status: /төлөв|статус/,
};

const VIEW_ORDER_RE = /\/vieworder\/(\d{1,20})\/(\d{4}-\d{2}-\d{2})/i;

export function parseShipmentOrders(html: string, env: BtgtEnv = btgtEnv()): ParsedOrderRow[] {
  const $ = cheerio.load(html);
  // The table is the configured selector, or the table whose rows link to ViewOrder.
  let table = env.orderTableSelector ? $(env.orderTableSelector).first() : $();
  if (!table.length) {
    table = $("table")
      .filter((_, t) => $(t).find("a[href]").toArray().some((a) => VIEW_ORDER_RE.test($(a).attr("href") ?? "")))
      .last();
  }
  if (!table.length) {
    // A shipment without orders is valid; a page without any table is not.
    if (!$("table").length) throw new BtgtParseError("Захиалгын жагсаалтын хүснэгт олдсонгүй");
    return [];
  }
  const cols = mapColumns(headerTexts($, table), ORDER_COLUMNS);
  const out: ParsedOrderRow[] = [];
  const seen = new Set<string>();
  for (const tr of dataRows($, table)) {
    const cells = $(tr).children("td").toArray();
    const link = $(tr)
      .find("a[href]")
      .toArray()
      .map((a) => $(a).attr("href") ?? "")
      .find((h) => VIEW_ORDER_RE.test(h));
    if (!link) continue;
    const viewPath = toStoredPath(link, env);
    const m = link.match(VIEW_ORDER_RE);
    if (!viewPath || !m || seen.has(m[1])) continue;
    seen.add(m[1]);
    out.push({
      externalId: m[1],
      orderDate: m[2] ?? parseDay(cellText($, cells, cols.orderDate)),
      invoiceNumber: cellText($, cells, cols.invoiceNumber) || null,
      customerName: cellText($, cells, cols.customerName) || null,
      customerCode: cellText($, cells, cols.customerCode) || null,
      customerId: cellText($, cells, cols.customerId) || null,
      orderTaker: cellText($, cells, cols.orderTaker) || null,
      deliveryPerson: cellText($, cells, cols.deliveryPerson) || null,
      paymentMethod: cellText($, cells, cols.paymentMethod) || null,
      orderAmount: parseAmount(cellText($, cells, cols.orderAmount)),
      deliveredAmount: parseAmount(cellText($, cells, cols.deliveredAmount)),
      returnAmount: parseAmount(cellText($, cells, cols.returnAmount)),
      status: cellText($, cells, cols.status) || null,
      viewPath,
    });
  }
  return out;
}

// ------------------------------------------------------------------ Level 3: invoice

export type ParsedInvoiceLine = {
  lineNo: number;
  productName: string;
  productCode: string;
  packageSize: string | null;
  boxQty: string;
  looseQty: string;
  totalQty: string; // the unit-based quantity used for sales aggregation
  unitPrice: string | null;
  lineTotal: string;
  barcode: string | null;
};

export type ParsedInvoice = {
  invoiceNumber: string | null;
  invoiceAt: Date | null;
  paymentMethod: string | null;
  organization: string | null;
  customerName: string | null;
  customerAddress: string | null;
  deliveryPerson: string | null;
  /** Totals printed on the invoice (null if not shown). */
  printedQty: string | null;
  printedAmount: string | null;
  /** Totals calculated from the canonical lines. */
  totalQty: string;
  totalAmount: string;
  lines: ParsedInvoiceLine[];
  warnings: string[];
  contentHash: string;
};

const HEADER_LABELS: Record<"invoiceNumber" | "invoiceAt" | "paymentMethod" | "organization" | "customerName" | "customerAddress" | "deliveryPerson" | "totalQty" | "totalAmount", RegExp> = {
  invoiceNumber: /падаан(ы)? ?(№|дугаар)|баримтын дугаар|^№$/,
  invoiceAt: /огноо|хугацаа/,
  paymentMethod: /төлбөр(ийн)? ?(хэлбэр|төрөл)|төлөлт/,
  organization: /байгууллага|нийлүүлэгч|борлуулагч байгууллага/,
  customerName: /харилцагч|худалдан авагч|дэлгүүр/,
  customerAddress: /хаяг/,
  deliveryPerson: /борлуулагч|түгээгч|хүргэсэн/,
  totalQty: /нийт тоо|нийт ширхэг|тоо ширхэг/,
  totalAmount: /нийт (төлөх )?дүн|төлөх дүн|нийт үнэ/,
};

/** label -> value pairs from table.Padaan ("Label: value" cells or label/value cell pairs). */
function headerPairs($: cheerio.CheerioAPI, root: cheerio.Cheerio<AnyNode>): [string, string][] {
  const pairs: [string, string][] = [];
  root.find("table.Padaan td, table.Padaan th").each((_, c) => {
    const t = clean($(c).text());
    const m = t.match(/^([^:：]{2,60})[:：]\s*(.*)$/);
    if (m) pairs.push([norm(m[1]), clean(m[2])]);
  });
  root.find("table.Padaan tr").each((_, tr) => {
    const cells = $(tr).children("td,th").toArray().map((c) => clean($(c).text()));
    for (let i = 0; i + 1 < cells.length; i += 2) {
      if (cells[i] && !cells[i].includes(":") && cells[i + 1]) pairs.push([norm(cells[i]), cells[i + 1]]);
    }
  });
  return pairs;
}

function pick(pairs: [string, string][], re: RegExp, exclude?: RegExp): string | null {
  const p = pairs.find(([k, v]) => re.test(k) && v && !(exclude && exclude.test(k)));
  return p ? p[1] : null;
}

export function parseInvoice(html: string): ParsedInvoice {
  const $ = cheerio.load(html);
  const area = $("#print_area").first();
  if (!area.length) throw new BtgtParseError("Падааны хэсэг (#print_area) олдсонгүй");
  const canonical = area.find("#print1x table.list").first();
  if (!canonical.length) throw new BtgtParseError("Падааны бүтээгдэхүүний хүснэгт (#print1x table.list) олдсонгүй");
  const warnings: string[] = [];

  const lines: ParsedInvoiceLine[] = [];
  for (const tr of canonical.find("tr").toArray()) {
    const cells = $(tr).children("td").toArray().map((c) => clean($(c).text()));
    // Product rows have exactly nine columns and a numeric row number (totals/headers are skipped).
    if (cells.length !== 9 || !/^\d+$/.test(cells[0])) continue;
    const [no, name, code, pkg, box, loose, total, price, lineTotal] = cells;
    if (!code && !name) continue;
    lines.push({
      lineNo: parseInt(no, 10),
      productName: name,
      productCode: code || `NOCODE:${nameKey(name)}`,
      packageSize: parseAmount(pkg),
      boxQty: parseQty(box),
      looseQty: parseQty(loose),
      totalQty: parseQty(total),
      unitPrice: parseAmount(price),
      lineTotal: parseAmount(lineTotal) ?? "0",
      barcode: null,
    });
  }
  // Duplicate line numbers would double count: keep the first occurrence only.
  const unique = lines.filter((l, i) => lines.findIndex((x) => x.lineNo === l.lineNo) === i);
  if (unique.length !== lines.length) warnings.push("Давхардсан мөрийн дугаар алгаслаа");

  // Optional barcodes from the POS layout, matched by product code only after validation.
  area.find("#print_pos tr").each((_, tr) => {
    const txt = $(tr).children("td").toArray().map((c) => clean($(c).text())).join(" | ");
    const bc = txt.match(/(?:^| )(\d{8}|\d{12,14})(?= |$)/);
    if (!bc) return;
    const line = unique.find((l) => !l.barcode && txt.includes(l.productCode) && l.productCode.length >= 3);
    if (line) line.barcode = bc[1];
  });

  const pairs = headerPairs($, area);
  // Printed totals: the canonical table's total row, then the header table.
  let printedQty: string | null = null;
  let printedAmount: string | null = null;
  canonical.find("tr").each((_, tr) => {
    const cells = $(tr).children("td,th").toArray().map((c) => clean($(c).text()));
    if (!cells.some((c) => /^нийт|^дүн$|^бүгд/i.test(c))) return;
    const nums = cells.map((c) => parseAmount(c)).filter((n): n is string => n !== null);
    if (nums.length >= 2) {
      printedAmount = nums[nums.length - 1];
      printedQty = nums[nums.length - 2];
    } else if (nums.length === 1) printedAmount = nums[0];
  });
  printedQty = printedQty ?? parseAmount(pick(pairs, HEADER_LABELS.totalQty));
  printedAmount = printedAmount ?? parseAmount(pick(pairs, HEADER_LABELS.totalAmount));

  const totalQty = sumDecimals(unique.map((l) => l.totalQty));
  const totalAmount = sumDecimals(unique.map((l) => l.lineTotal));
  if (printedQty !== null && !D(printedQty).equals(totalQty)) warnings.push(`Нийт тоо зөрүүтэй: падаанд ${printedQty}, мөрүүдээс ${totalQty.toString()}`);
  if (printedAmount !== null && !D(printedAmount).equals(totalAmount)) warnings.push(`Нийт дүн зөрүүтэй: падаанд ${printedAmount}, мөрүүдээс ${totalAmount.toString()}`);
  for (const l of unique) {
    if (l.unitPrice && !D(l.unitPrice).times(l.totalQty).equals(l.lineTotal)) warnings.push(`${l.lineNo}-р мөр: үнэ × тоо ≠ дүн`);
  }

  const invoiceAtText = pick(pairs, HEADER_LABELS.invoiceAt);
  const parsed = {
    invoiceNumber: pick(pairs, HEADER_LABELS.invoiceNumber),
    invoiceAt: parseUbDateTime(invoiceAtText),
    paymentMethod: pick(pairs, HEADER_LABELS.paymentMethod),
    organization: pick(pairs, HEADER_LABELS.organization, /харилцагч/),
    customerName: pick(pairs, HEADER_LABELS.customerName, /хаяг|утас|регистр/),
    customerAddress: pick(pairs, HEADER_LABELS.customerAddress),
    deliveryPerson: pick(pairs, HEADER_LABELS.deliveryPerson, /байгууллага/),
  };
  const contentHash = crypto
    .createHash("sha256")
    .update(JSON.stringify([parsed.invoiceNumber, parsed.paymentMethod, unique.map((l) => [l.lineNo, l.productCode, l.totalQty, l.unitPrice, l.lineTotal])]))
    .digest("hex");
  return {
    ...parsed,
    printedQty,
    printedAmount,
    totalQty: totalQty.toString(),
    totalAmount: totalAmount.toString(),
    lines: unique,
    warnings,
    contentHash,
  };
}

// ------------------------------------------------------------------ session / login pages

/** A page that asks for a password means the session is not (or no longer) authenticated. */
export function looksLikeLoginPage(html: string): boolean {
  const $ = cheerio.load(html);
  return $("input[type=password]").length > 0;
}

export function loginChallenge(html: string) {
  if (/captcha|cf-turnstile/i.test(html)) return "CAPTCHA";
  if (/one-time-code|нэг удаагийн код|баталгаажуулах код|\b(?:otp|mfa|2fa)\b|two[- ]factor|(?:name|id)=["'][^"']*(?:otp|mfa)/i.test(html)) return "MFA";
  return null;
}

export function parseLoginForm(html: string) {
  const $ = cheerio.load(html);
  const password = $("form input[type=password]:enabled").first();
  const form = password.closest("form");
  // app.gps.mn renders standalone inputs and posts aliases through jQuery.
  // Recognize only this known handler. Never evaluate upstream JavaScript.
  const ajaxPath = "/index.php/ajax/index/login";
  const ajax = !form.length && $("input[name=username]").length > 0 &&
    $("input[type=password][name=password]").length > 0 && $("script").toArray().some(el => {
      const script = $(el).text();
      return script.includes(ajaxPath) && /\$\.post\(\s*status_page\s*,\s*\{\s*u\s*:\s*user\s*,\s*p\s*:\s*pass\s*,\s*a\s*:\s*alogin/.test(script);
    });
  if (!form.length && !ajax) return null;
  const inputs = (ajax ? $.root() : form).find("input[name]:enabled");
  const candidates = inputs.filter("input:not([type]), [type=text], [type=email], [type=tel], [type=number]");
  const username = candidates.filter("[autocomplete~=username]").first().attr("name")
    || candidates.filter((_, el) => /user|login|email|account|phone/i.test($(el).attr("name")!)).first().attr("name")
    || candidates.first().attr("name");
  const buttons = form.find("button:not([type]):enabled, button[type=submit]:enabled, input[type=submit]:enabled");
  const login = buttons.filter((_, el) => /login|sign[ -]?in|нэвтрэх/i.test([$(el).attr("name"), $(el).attr("value"), $(el).text()].join(" ")));
  const submit = (login.length ? login : buttons).first();
  const fields: Record<string, string | string[]> = Object.create(null);
  inputs.filter("[type=hidden]").add(submit).each((_, el) => {
    const name = $(el).attr("name");
    if (!name) return;
    const value = $(el).attr("value") ?? "";
    fields[name] = fields[name] === undefined ? value : [fields[name], value].flat();
  });
  if (ajax) fields.a = $("input[name=autologin]:checked").length ? "checked" : "";
  const csrf = $('meta[name="csrf-token"]').attr("content");
  const param = $('meta[name="csrf-param"]').attr("content");
  if (csrf && param) fields[param] ??= csrf;
  return {
    ajax,
    action: ajax ? ajaxPath : submit.attr("formaction") ?? form.attr("action") ?? null,
    method: (submit.attr("formmethod") || form.attr("method") || "post").trim().toLowerCase(),
    usernameNames: candidates.toArray().map(el => $(el).attr("name")!),
    username: ajax ? "u" : username,
    password: ajax ? "p" : password.attr("name"), fields,
    csrfHeader: csrf && !param ? csrf : undefined,
    inputNames: inputs.toArray().map((i) => `${$(i).attr("name")} (${($(i).attr("type") || "text").toLowerCase()})`),
    hasCaptcha: loginChallenge(html) === "CAPTCHA",
  };
}
