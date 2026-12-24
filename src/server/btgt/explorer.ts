// BTGT feasibility study (PoC) — passive system explorer.
//
// SAFETY: this module never submits a form, never follows a discovered link
// and never guesses URLs. It only GETs pages that are already verified
// read-only (READ_ONLY_PATHS / customer orders) or EXACT paths an
// administrator listed in BTGT_EXPLORER_PAGES (safeUrl purpose "explore",
// enforced again in BtgtHttp). Everything else found in the HTML is reported
// as "observed, not fetched". Only sanitized metadata leaves this module:
// path templates, field names, headers and counts — never row data, hidden
// field values, cookies or credentials. Nothing is written to disk or MariaDB.
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { btgtEnv, type BtgtEnv } from "@/server/btgt/config";
import type { BtgtClient } from "@/server/btgt/client";
import { SHIPMENT_LIST_PATH } from "@/server/btgt/client";
import { parseCustomerOrders } from "@/server/btgt/customer-orders";
import { parseInvoice, parseShipmentList, parseShipmentOrders } from "@/server/btgt/parse";
import { CUSTOMER_ORDERS_PATH, looksLikeMutation, safeUrl } from "@/server/btgt/urls";
import { ubDayKey } from "@/lib/format";
import type {
  Discovery, EndpointInfo, Evidence, Feasibility, FeasibilityReport, FieldInfo, FormInfo, FormPurpose,
  LinkInfo, LinkKind, MenuInfo, MenuItem, PageReport, Risk, ScriptRef, TableInfo,
} from "@/lib/btgt-feasibility";

const MAX_PAGES = 15;
const MAX_LINKS = 300;
const MAX_FORMS = 40;
const MAX_REFS = 150;

const clean = (s: string | undefined | null) => (s ?? "").replace(/[\s\u00a0]+/g, " ").trim();
const short = (s: string, n = 80) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Extra write hints for CLASSIFICATION only (the request guard uses urls.ts FORBIDDEN). */
const WRITE_HINT = /(add|new|create|insert|save|store|update|edit|delete|remove|cancel|approve|confirm|submit|import|upload|transfer|payment|pay(?![a-z]*list)|lock|unlock|close(?!dorder)|reopen|post(?!er)|hadgal|nemeh|ustga|batal|tsutsal)/i;
const DESTRUCTIVE = /(delete|remove|cancel|approve|confirm|lock|unlock|close(?!dorder)|reopen|transfer|payment|ustga|batal|tsutsal|устгах|цуцлах|батлах|түгжих|тайлах|хаах)/i;

/**
 * URL -> sanitized template: numeric segments {id}, dates {date}, long tokens
 * {token}; query VALUES replaced by {v}. Record ids and dates never leave as data.
 */
export function pathTemplate(u: URL): string {
  const segs = u.pathname.split("/").map((s) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return "{date}";
    if (/^\d+$/.test(s)) return "{id}";
    if (/^[A-Za-z0-9_-]{24,}$/.test(s) && /\d/.test(s)) return "{token}";
    return s;
  });
  const keys = [...new Set([...u.searchParams.keys()])].slice(0, 20);
  return segs.join("/") + (keys.length ? "?" + keys.map((k) => `${k}={v}`).join("&") : "");
}

function resolve(href: string, base: string): URL | null {
  try {
    return new URL(href.trim(), base);
  } catch {
    return null;
  }
}

/** Classify a link WITHOUT fetching it. */
export function classifyHref(href: string | undefined, base: string, env: BtgtEnv = btgtEnv()): { kind: LinkKind; template: string | null } {
  const h = (href ?? "").trim();
  if (!h || h === "#" || h.startsWith("#")) return { kind: "anchor", template: null };
  if (/^javascript:/i.test(h)) return { kind: "javascript", template: null };
  if (/^(mailto|tel|data):/i.test(h)) return { kind: "external", template: null };
  const u = resolve(h, base);
  if (!u || !/^https?:$/.test(u.protocol)) return { kind: "external", template: null };
  if (!env.allowedHosts.includes(u.hostname.toLowerCase())) return { kind: "external", template: `${u.origin}/…` };
  const template = pathTemplate(u);
  let path = u.pathname.toLowerCase();
  try {
    path = decodeURIComponent(u.pathname).toLowerCase();
  } catch { /* keep raw */ }
  if (looksLikeMutation(path)) return { kind: "potential-write", template };
  try {
    safeUrl(u.href, "read", env);
    return { kind: "approved-read", template };
  } catch { /* not a verified read page */ }
  try {
    safeUrl(u.href, "explore", env);
    return { kind: "explorer-approved", template };
  } catch { /* not admin-verified */ }
  if (WRITE_HINT.test(path)) return { kind: "potential-write", template };
  return { kind: "unverified", template };
}

function evidenceForKind(kind: LinkKind | null): Evidence {
  if (kind === "approved-read" || kind === "explorer-approved") return kind === "approved-read" ? "verified-read" : "observed";
  if (kind === "potential-write") return "potential-write";
  return "unknown";
}

// ------------------------------------------------------------------ page analysis

const MENU_CONTAINERS = "nav, aside, header, #sidebar, .sidebar, .navbar, .menu, #menu, .main-menu, .side-menu, ul.nav, .nav-menu, #nav, .page-sidebar";

function analyzeMenus($: cheerio.CheerioAPI, base: string, env: BtgtEnv, pageLabel: string): MenuInfo[] {
  const roots = $(MENU_CONTAINERS).toArray().filter((el) => $(el).find("a").length >= 3);
  // Outermost containers only.
  const outer = roots.filter((el) => !roots.some((o) => o !== el && $(o).find(el as never).length > 0));
  const menus: MenuInfo[] = [];
  const item = (a: AnyNode): MenuItem => {
    const c = classifyHref($(a).attr("href"), base, env);
    return { text: short(clean($(a).text()) || clean($(a).attr("title")) || "—", 60), template: c.template, kind: c.kind };
  };
  for (const root of outer) {
    const top = $(root).find("ul").first();
    const lis = top.length ? top.children("li").toArray() : [];
    const loose: MenuItem[] = [];
    for (const li of lis) {
      const sub = $(li).children("ul, div").find("a").toArray();
      const head = $(li).children("a, span, div").first();
      const label = short(clean(head.clone().children("ul").remove().end().text()) || clean($(li).contents().first().text()) || "—", 60);
      if (sub.length) menus.push({ label, items: sub.slice(0, 60).map(item), page: pageLabel });
      else {
        const a = $(li).find("a").first();
        if (a.length) loose.push(item(a[0]));
      }
    }
    if (!lis.length) loose.push(...$(root).find("a").toArray().slice(0, 60).map(item));
    if (loose.length) menus.push({ label: "Үндсэн цэс", items: loose, page: pageLabel });
  }
  return menus.slice(0, 60);
}

function analyzeTables($: cheerio.CheerioAPI): TableInfo[] {
  return $("table").toArray().slice(0, 40).map((t, i) => {
    const id = $(t).attr("id");
    const cls = clean($(t).attr("class")).split(" ").filter(Boolean)[0];
    let headRow = $(t).find("thead tr").last();
    if (!headRow.length) headRow = $(t).find("tr").filter((_, tr) => $(tr).children("th").length > 0).first();
    const headers = headRow.children("th,td").toArray().map((c) => short(clean($(c).text()), 50)).slice(0, 40);
    const rowCount = $(t).find("tr").toArray().filter((tr) => $(tr).children("td").length > 0).length;
    return { selector: id ? `table#${id}` : cls ? `table.${cls}` : `table:nth-of-type(${i + 1})`, headers, rowCount };
  }).filter((t) => t.headers.length > 0 || t.rowCount > 0);
}

const CUSTOMER_ORDERS_TEMPLATE = pathTemplate(new URL(CUSTOMER_ORDERS_PATH, "https://app.gps.mn")).toLowerCase();
const CSRF_NAME = /csrf|xsrf|_token|authenticity|nonce/i;

function fieldsOf($: cheerio.CheerioAPI, scope: cheerio.Cheerio<AnyNode>): { fields: FieldInfo[]; submits: string[]; file: boolean } {
  const fields: FieldInfo[] = [];
  const submits: string[] = [];
  let file = false;
  scope.find("input, select, textarea, button").each((_, el) => {
    const tag = (el as { tagName?: string }).tagName?.toLowerCase() ?? "";
    const type = (($(el).attr("type") || (tag === "button" ? "submit" : tag === "input" ? "text" : tag)) as string).toLowerCase();
    if (tag === "button" || ["submit", "button", "reset", "image"].includes(type)) {
      const label = short(clean($(el).text()) || clean($(el).attr("value")) || clean($(el).attr("title")) || type, 40);
      submits.push(label);
      return;
    }
    if (type === "file") file = true;
    const name = clean($(el).attr("name"));
    if (!name || fields.some((f) => f.name === name)) return;
    fields.push({
      name: short(name, 60),
      tag: tag as FieldInfo["tag"],
      type,
      required: $(el).is("[required]") || /required/i.test($(el).attr("class") ?? ""),
      hidden: type === "hidden",
      ...(tag === "select" ? { multiple: $(el).is("[multiple]"), optionCount: $(el).find("option").length } : {}),
    });
  });
  return { fields: fields.slice(0, 80), submits: [...new Set(submits)].slice(0, 10), file };
}

/** Purpose, evidence, feasibility and risk of a form — evidence-based, never optimistic for writes. */
export function assessForm(f: Omit<FormInfo, "purpose" | "evidence" | "feasibility" | "risk" | "notes" | "missing">): Pick<FormInfo, "purpose" | "evidence" | "feasibility" | "risk" | "notes" | "missing"> {
  const notes: string[] = [];
  const missing: string[] = [];
  const names = f.fields.map((x) => x.name.toLowerCase());
  const labels = f.submitLabels.join(" ").toLowerCase();
  const target = (f.action ?? "").toLowerCase();
  const isLogin = f.fields.some((x) => x.type === "password");
  const searchy = names.some((n) => /search|date|filter|from|to$|хайх/.test(n)) || /хайх|search|шүүх|filter/.test(labels);
  const writeWords = WRITE_HINT.test(target) || /хадгалах|нэмэх|илгээх|бүртгэх|засах|save|add|submit|update/.test(labels);
  const destructive = DESTRUCTIVE.test(target) || DESTRUCTIVE.test(labels);
  // The two report searches allowed by BtgtHttp (verified by the existing integration).
  const verifiedSearch = f.method === "POST" && (
    (/\/index\.php\/home\/index\/closedorderlist$/i.test(target) && names.includes("searchdate") && names.includes("searchdate2")) ||
    (target === CUSTOMER_ORDERS_TEMPLATE && names.includes("searchdate")));

  let purpose: FormPurpose;
  if (isLogin) purpose = "login";
  else if (verifiedSearch || (searchy && !writeWords && !destructive && !names.some((n) => /qty|price|amount|too|une/.test(n)))) purpose = "search";
  else if (f.method === "POST" || writeWords || destructive) purpose = "data-entry";
  else purpose = "unknown";

  if (purpose === "login") {
    notes.push("Нэвтрэлтийг одоо байгаа BTGT интеграц гүйцэтгэдэг. Шинээр илгээхгүй.");
    return { purpose, evidence: "observed", feasibility: "feasible", risk: "low", notes, missing };
  }
  if (verifiedSearch) {
    notes.push("Одоо байгаа интеграц энэ хайлтыг ашиглаж, зөвхөн унших болохыг баталгаажуулсан.");
    return { purpose, evidence: "verified-read", feasibility: "feasible", risk: "low", notes, missing };
  }
  if (purpose === "search") {
    notes.push("Нэр, бүтцээр хайлтын форм гэж таамагласан. Хүсэлтийг илгээж туршаагүй.");
    missing.push("Хайлтын хүсэлт өгөгдөл өөрчлөхгүй гэдгийн баталгаа");
    return { purpose, evidence: "inferred", feasibility: "potential", risk: f.method === "POST" ? "medium" : "low", notes, missing };
  }

  // Data-entry or unknown: never "feasible" — nothing is ever submitted in this PoC.
  const evidence: Evidence = purpose === "data-entry" ? "potential-write" : "unknown";
  missing.push("Серверийн бизнесийн дүрэм, баталгаажуулалт");
  missing.push("Амжилттай болон алдааны хариуны формат");
  if (!f.requiredFields.length) missing.push("Заавал бөглөх талбарууд (HTML required атрибутгүй — сервер дээр шалгадаг байж болно)");
  if (f.csrfFields.length) missing.push("CSRF токены хүчинтэй хугацаа, дахин ашиглах эсэх");
  if (f.fields.some((x) => x.tag === "select")) missing.push("Сонголтын утгууд хамаарах BTGT бүртгэлүүд (харилцагч, бараа, агуулах г.м.)");
  if (f.jsHandlers.length) missing.push("JavaScript-ийн нэмэлт тооцоолол / талбар нэмэх эсэх");
  if (!f.csrfFields.length) notes.push("CSRF токен илрээгүй (сесс cookie-д тулгуурладаг байж магадгүй).");
  notes.push("Энэ PoC хэзээ ч илгээхгүй. Action URL олдсон нь бичих интеграц ажиллана гэсэн нотолгоо биш.");

  let feasibility: Feasibility;
  if (f.hasFileUpload) {
    feasibility = "vendor";
    notes.push("Файл хуулах талбартай — нийлүүлэгчийн тайлбар шаардлагатай.");
  } else if (destructive) {
    feasibility = "test-env";
    notes.push("Устгах/батлах/цуцлах/түгжих төрлийн үйлдэл — зөвхөн тусдаа тест орчинд шалгана.");
  } else if (f.action === null || f.orphan) {
    feasibility = "insufficient";
    notes.push("Хүсэлтийг JavaScript бүрдүүлдэг — кодын нарийвчилсан шинжилгээ эсвэл хөтөч суурьтай (Playwright) ажиглалт шаардлагатай.");
  } else if (purpose === "data-entry" && f.fields.length) {
    feasibility = "potential";
    notes.push("Энгийн HTML POST форм: талбаруудыг серверээс илгээх нь онолын хувьд боломжтой, гэхдээ тест орчинд баталгаажуулах шаардлагатай.");
  } else {
    feasibility = "insufficient";
  }
  const risk: Risk = purpose === "data-entry" ? "high" : "medium";
  return { purpose, evidence, feasibility, risk, notes, missing };
}

function analyzeForms($: cheerio.CheerioAPI, base: string, env: BtgtEnv, pageLabel: string, module: string): FormInfo[] {
  const out: FormInfo[] = [];
  const metaCsrf = $('meta[name="csrf-token"], meta[name="_token"], meta[name="csrf-param"]').length > 0;
  const build = (scope: cheerio.Cheerio<AnyNode>, form: cheerio.Cheerio<AnyNode> | null, i: number) => {
    const { fields, submits, file } = fieldsOf($, scope);
    if (!fields.length && !submits.length) return;
    const rawAction = form ? form.attr("action") : undefined;
    let action: string | null = null;
    let actionKind: LinkKind | null = null;
    if (form && !/^javascript:/i.test(clean(rawAction))) {
      const c = classifyHref(clean(rawAction) || base, base, env);
      action = c.template;
      actionKind = c.kind;
    }
    const jsHandlers = [...new Set(
      [form, ...scope.find("[onclick],[onsubmit],[onchange]").toArray().map((e) => $(e))]
        .flatMap((el) => (el ? ["onsubmit", "onclick", "onchange"].filter((ev) => el.attr(ev)).map((ev) => `${ev}: ${short(clean(el.attr(ev)), 60)}`) : [])),
    )].slice(0, 10);
    const csrfFields = fields.filter((x) => CSRF_NAME.test(x.name)).map((x) => x.name);
    if (metaCsrf) csrfFields.push("<meta csrf>");
    const base0 = {
      id: `${pageLabel}#${form ? clean(form.attr("id")) || clean(form.attr("name")) || `form${i + 1}` : "formgui"}`,
      page: pageLabel,
      module,
      action,
      actionKind,
      method: (form ? clean(form.attr("method")).toUpperCase() === "POST" ? "POST" : "GET" : "POST") as "GET" | "POST",
      enctype: form ? clean(form.attr("enctype")) || null : null,
      fields,
      requiredFields: fields.filter((x) => x.required && !x.hidden).map((x) => x.name),
      optionalFields: fields.filter((x) => !x.required && !x.hidden).map((x) => x.name),
      hiddenFields: fields.filter((x) => x.hidden).map((x) => x.name),
      csrfFields,
      submitLabels: submits,
      jsHandlers,
      hasFileUpload: file,
      orphan: !form,
    };
    out.push({ ...base0, ...assessForm(base0) });
  };
  $("form").toArray().slice(0, MAX_FORMS).forEach((f, i) => build($(f), $(f), i));
  // Named controls outside any form (sent with jQuery): one pseudo-form per page.
  const orphanScope = $("body").clone();
  orphanScope.find("form").remove();
  if (orphanScope.find("input[name], select[name], textarea[name]").length) build(orphanScope, null, 0);
  return out;
}

const AJAX_RES: { kind: ScriptRef["kind"]; re: RegExp; method: (m: RegExpExecArray) => string | null; url: (m: RegExpExecArray) => string }[] = [
  { kind: "ajax", re: /\$\.(post|get|getJSON)\s*\(\s*(['"`])([^'"`]{1,200})\2/g, method: (m) => (m[1] === "post" ? "POST" : "GET"), url: (m) => m[3] },
  { kind: "fetch", re: /\bfetch\s*\(\s*(['"`])([^'"`]{1,200})\1/g, method: () => null, url: (m) => m[2] },
  { kind: "xhr", re: /\.open\s*\(\s*['"](GET|POST|PUT|DELETE)['"]\s*,\s*(['"`])([^'"`]{1,200})\2/gi, method: (m) => m[1].toUpperCase(), url: (m) => m[3] },
  { kind: "location", re: /location(?:\.href)?\s*=\s*(['"`])([^'"`]{1,200})\1/g, method: () => "GET", url: (m) => m[2] },
  { kind: "endpoint-ref", re: /(['"`])((?:https?:\/\/[^'"`\s]+?)?\/?index\.php\/[A-Za-z0-9_/.-]{1,150})\1/g, method: () => null, url: (m) => m[2] },
];

function scanCode(code: string, base: string, env: BtgtEnv, page: string, out: ScriptRef[]) {
  // $.ajax({ url: '...', type: 'POST' })
  for (const m of code.matchAll(/\$\.ajax\s*\(\s*\{([\s\S]{0,600}?)\}\s*\)/g)) {
    const url = m[1].match(/url\s*:\s*(['"`])([^'"`]{1,200})\1/);
    const meth = m[1].match(/(?:type|method)\s*:\s*['"](\w+)['"]/i);
    if (url) push(out, "ajax", meth ? meth[1].toUpperCase() : "GET", url[2], base, env, page);
  }
  for (const spec of AJAX_RES) {
    spec.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = spec.re.exec(code))) push(out, spec.kind, spec.method(m), spec.url(m), base, env, page);
  }
}

function push(out: ScriptRef[], kind: ScriptRef["kind"], method: string | null, raw: string, base: string, env: BtgtEnv, page: string) {
  if (out.length >= MAX_REFS || raw.includes("${") || raw.includes("+")) return;
  const c = classifyHref(raw, base, env);
  if (!c.template || c.kind === "external") return;
  let evidence = evidenceForKind(c.kind);
  // A POST is not assumed to write, nor a GET to be read-only.
  if (evidence === "verified-read" && method === "POST") evidence = "unknown";
  if (out.some((r) => r.template === c.template && r.kind === kind && r.method === method)) return;
  out.push({ kind, method, template: c.template, evidence, page });
}

/** Passive analysis of one page's HTML. Pure (fixtures in tests). */
export function analyzePage(html: string, pageUrl: string, label: string, env: BtgtEnv = btgtEnv()): Omit<PageReport, "key" | "status" | "httpStatus" | "durationMs" | "error" | "parsed"> {
  const $ = cheerio.load(html);
  const u = resolve(pageUrl, env.baseUrl + "/");
  const path = u ? pathTemplate(u) : "?";
  const title = short(clean($("title").first().text()) || clean($("h1, h2, .page-title, .title").first().text()), 120) || null;
  const moduleName = title || label;

  const linkMap = new Map<string, LinkInfo>();
  $("a[href], area[href]").each((_, a) => {
    if (linkMap.size >= MAX_LINKS) return;
    const c = classifyHref($(a).attr("href"), pageUrl, env);
    if (!c.template) return;
    const key = c.template;
    if (!linkMap.has(key)) linkMap.set(key, { template: key, text: short(clean($(a).text()) || clean($(a).attr("title")) || "—", 60), kind: c.kind, pages: [label] });
  });

  const scriptRefs: ScriptRef[] = [];
  $("script").each((_, s) => {
    const src = $(s).attr("src");
    if (src) {
      const c = classifyHref(src, pageUrl, env);
      if (c.template && scriptRefs.length < MAX_REFS) scriptRefs.push({ kind: "script-src", method: null, template: c.template, evidence: "observed", page: label });
      return;
    }
    scanCode($(s).text(), pageUrl, env, label, scriptRefs);
  });

  const handlerCount = new Map<string, number>();
  const fnNames = new Set<string>();
  $("*").each((_, el) => {
    const attribs = (el as { attribs?: Record<string, string> }).attribs ?? {};
    for (const [k, v] of Object.entries(attribs)) {
      if (!/^on[a-z]+$/.test(k)) continue;
      handlerCount.set(k, (handlerCount.get(k) ?? 0) + 1);
      const fn = v.match(/^\s*(?:return\s+)?([A-Za-z_$][\w$.]*)\s*\(/);
      if (fn && fnNames.size < 60) fnNames.add(fn[1]);
      scanCode(v, pageUrl, env, label, scriptRefs);
    }
  });

  const pagination: string[] = [];
  if ($(".pagination, .paging, .pager, ul.pages").length) pagination.push("Хуудаслалтын элемент (.pagination г.м.)");
  if ($("a[href*='page='], a[href*='/page/'], a[href*='per_page']").length) pagination.push("Хуудасны холбоос (page=…)");
  if (/\.DataTable\s*\(|\.dataTable\s*\(/.test(html)) pagination.push("DataTables (браузер талын хуудаслалт/хайлт)");

  return {
    label,
    path,
    title,
    menus: analyzeMenus($, pageUrl, env, label),
    links: [...linkMap.values()],
    tables: analyzeTables($),
    forms: analyzeForms($, pageUrl, env, label, moduleName),
    scriptRefs,
    handlers: [...handlerCount.entries()].map(([event, count]) => ({ event, count })).sort((a, b) => b.count - a.count),
    handlerFunctions: [...fnNames],
    pagination,
  };
}

// ------------------------------------------------------------------ orchestration

type Target = { key: string; label: string; path: string; parser?: (html: string) => { parser: string; records: number; next?: string | null } };

function safeMessage(e: unknown): string {
  if (e instanceof Error && /^(Btgt|BtgtUrl|BtgtHttp|BtgtParse|BtgtSession|BtgtLogin|BtgtRate|BtgtBody)/.test(e.name)) return e.message;
  return "Хуудсыг уншиж чадсангүй";
}

/**
 * Manually triggered discovery. Bounded: at most MAX_PAGES GET requests (plus
 * one verified report search when today has no shipments), sequential, with
 * the client's throttle and timeout.
 */
export async function runDiscovery(client: BtgtClient, env: BtgtEnv = btgtEnv(), now = new Date()): Promise<Discovery> {
  const startedAt = now.toISOString();
  const pages: PageReport[] = [];
  let sampleOrders: string | null = null;
  let sampleInvoice: string | null = null;

  const visit = async (t: Target, fetcher?: () => Promise<{ html: string; url: string; status: number }>) => {
    if (pages.length >= MAX_PAGES) return;
    const started = Date.now();
    try {
      const r = fetcher ? await fetcher() : await client.explorePage(t.path);
      const a = analyzePage(r.html, r.url, t.label, env);
      let parsed: PageReport["parsed"] = null;
      if (t.parser) {
        try {
          const p = t.parser(r.html);
          parsed = { parser: p.parser, records: p.records, ok: true, message: null };
        } catch (e) {
          parsed = { parser: t.key, records: 0, ok: false, message: safeMessage(e) };
        }
      }
      pages.push({ ...a, key: t.key, status: "ok", httpStatus: r.status, durationMs: Date.now() - started, error: null, parsed });
    } catch (e) {
      pages.push({
        key: t.key, label: t.label, path: t.path, status: "failed", httpStatus: null, durationMs: Date.now() - started, error: safeMessage(e),
        title: null, menus: [], links: [], tables: [], forms: [], scriptRefs: [], handlers: [], handlerFunctions: [], pagination: [], parsed: null,
      });
    }
  };

  // 1. Shipment list (verified read page; its layout carries the main menu).
  await visit({
    key: "closed-order-list", label: "Хаагдсан ачилт (ClosedOrderList)", path: SHIPMENT_LIST_PATH,
    parser: (html) => {
      const rows = parseShipmentList(html, env);
      sampleOrders = rows.find((r) => r.detailPath)?.detailPath ?? null;
      return { parser: "parseShipmentList", records: rows.length };
    },
  });
  // No shipment today: one verified report search over the last 7 days to find a sample.
  if (!sampleOrders) {
    const to = ubDayKey(now);
    const from = ubDayKey(new Date(now.getTime() - 6 * 86400_000));
    try {
      const rows = parseShipmentList(await client.shipmentList(from, to), env);
      sampleOrders = rows.find((r) => r.detailPath)?.detailPath ?? null;
    } catch { /* recorded through the page list below */ }
  }
  // 2. Customer orders (verified read page).
  await visit({ key: "customer-orders", label: "Харилцагчийн захиалга (OrderListShop2)", path: CUSTOMER_ORDERS_PATH, parser: (html) => ({ parser: "parseCustomerOrders", records: parseCustomerOrders(html).length }) });
  // 3. One shipment's orders, 4. one invoice — only via links the verified pages gave.
  if (sampleOrders) {
    await visit({
      key: "shop-closed-order-list", label: "Ачилтын захиалгууд (ShopClosedOrderList)", path: sampleOrders,
      parser: (html) => {
        const rows = parseShipmentOrders(html, env);
        sampleInvoice = rows[0]?.viewPath ?? null;
        return { parser: "parseShipmentOrders", records: rows.length };
      },
    });
  } else {
    pages.push(skipped("shop-closed-order-list", "Ачилтын захиалгууд (ShopClosedOrderList)", "Сүүлийн 7 хоногт ачилт олдсонгүй — жишээ хуудас алгассан"));
  }
  if (sampleInvoice) {
    await visit({ key: "view-order", label: "Падаан (ViewOrder)", path: sampleInvoice, parser: (html) => ({ parser: "parseInvoice", records: parseInvoice(html).lines.length }) });
  } else {
    pages.push(skipped("view-order", "Падаан (ViewOrder)", "Жишээ захиалга олдсонгүй — алгассан"));
  }
  // 5. Admin-verified study pages (BTGT_EXPLORER_PAGES), GET only.
  for (const p of env.explorerPages) await visit({ key: `explorer:${p}`, label: `Судлах хуудас ${p}`, path: p });

  return aggregate(pages, env, startedAt, client.requests);
}

function skipped(key: string, label: string, reason: string): PageReport {
  return { key, label, path: "—", status: "skipped", httpStatus: null, durationMs: 0, error: reason, title: null, menus: [], links: [], tables: [], forms: [], scriptRefs: [], handlers: [], handlerFunctions: [], pagination: [], parsed: null };
}

export function aggregate(pages: PageReport[], env: BtgtEnv, startedAt: string, requests: number): Discovery {
  const menus: MenuInfo[] = [];
  for (const m of pages.flatMap((p) => p.menus)) {
    const same = menus.find((x) => x.label === m.label);
    if (!same) menus.push({ ...m, items: [...m.items] });
    else for (const i of m.items) if (!same.items.some((x) => x.text === i.text && x.template === i.template)) same.items.push(i);
  }
  const links = new Map<string, LinkInfo>();
  for (const l of pages.flatMap((p) => p.links)) {
    const prev = links.get(l.template);
    if (prev) prev.pages = [...new Set([...prev.pages, ...l.pages])];
    else links.set(l.template, { ...l, pages: [...l.pages] });
  }
  const forms = new Map<string, FormInfo>();
  for (const f of pages.flatMap((p) => p.forms)) {
    const key = `${f.action}|${f.method}|${f.fields.map((x) => x.name).join(",")}`;
    if (!forms.has(key)) forms.set(key, f);
  }
  const endpoints = new Map<string, EndpointInfo>();
  const add = (template: string, method: string | null, evidence: Evidence, source: string) => {
    const e = endpoints.get(template) ?? { template, methods: [], evidence, sources: [] };
    if (method && !e.methods.includes(method)) e.methods.push(method);
    if (!e.sources.includes(source)) e.sources.push(source);
    const rank: Evidence[] = ["potential-write", "verified-read", "observed", "inferred", "unknown"];
    if (rank.indexOf(evidence) < rank.indexOf(e.evidence)) e.evidence = evidence;
    endpoints.set(template, e);
  };
  for (const l of links.values()) if (!["anchor", "javascript", "external"].includes(l.kind)) add(l.template, "GET", evidenceForKind(l.kind), "холбоос");
  for (const f of forms.values()) if (f.action) add(f.action, f.method, f.evidence, "форм");
  for (const r of pages.flatMap((p) => p.scriptRefs)) if (r.kind !== "script-src") add(r.template, r.method, r.evidence, `JS (${r.kind})`);
  const modules = [...new Set(menus.map((m) => m.label).filter((l) => l !== "Үндсэн цэс" && l !== "—"))];
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    baseUrl: URL.canParse(env.baseUrl) ? new URL(env.baseUrl).origin : env.baseUrl,
    requests,
    writeEnabled: false,
    writeRequested: env.writeRequested,
    explorerPagesConfigured: env.explorerPages.length,
    pages,
    modules,
    menus,
    links: [...links.values()],
    forms: [...forms.values()],
    endpoints: [...endpoints.values()].sort((a, b) => a.template.localeCompare(b.template)),
  };
}

// ------------------------------------------------------------------ report

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/** Evidence-based Mongolian report. Writes are never reported as working. */
export function buildReport(d: Discovery, now = new Date()): FeasibilityReport {
  const ok = d.pages.filter((p) => p.status === "ok");
  const attempted = d.pages.filter((p) => p.status !== "skipped");
  const parsedOk = ok.filter((p) => p.parsed?.ok);
  const parsedBad = ok.filter((p) => p.parsed && !p.parsed.ok);
  const records = parsedOk.reduce((s, p) => s + (p.parsed?.records ?? 0), 0);
  const entry = d.forms.filter((f) => f.purpose === "data-entry");
  const jsBuilt = d.forms.filter((f) => f.action === null || f.orphan).length + d.endpoints.filter((e) => e.sources.some((s) => s.startsWith("JS"))).length;
  const unverifiedLinks = d.links.filter((l) => l.kind === "unverified").length;
  const writeLinks = d.links.filter((l) => l.kind === "potential-write").length;
  const menuItems = d.menus.reduce((s, m) => s + m.items.length, 0);
  const by = (k: Feasibility) => entry.filter((f) => f.feasibility === k);

  const q: FeasibilityReport["questions"] = [];
  q.push({
    n: 1, question: "BTGT-ийн одоо байгаа мэдээллийг MariaDB-д импортлохгүйгээр манай Next.js интерфейст шууд харуулж болох уу?",
    answer: parsedOk.length ? "yes" : ok.length ? "partial" : "unknown",
    text: parsedOk.length
      ? `${parsedOk.length} хуудсыг серверээс шууд уншиж, одоо байгаа parser-ээр задлан ${records} бичлэгийг санах ойд харууллаа. Бизнесийн бичлэгийг өгөгдлийн санд хадгалаагүй. "Шууд дата харах" хэсэг огноо, хайлт, хуудаслалт, дэлгэрэнгүйг мөн ийм байдлаар харуулна.`
      : "Энэ удаагийн судалгаагаар задалсан хуудас алга. Холболтыг шалгаад дахин ажиллуулна уу.",
  });
  q.push({
    n: 2, question: "BTGT-ийн аль модуль, хуудсанд одоо хандаж, задлах боломжтой вэ?",
    answer: ok.length ? (parsedBad.length || ok.length < attempted.length ? "partial" : "yes") : "unknown",
    text: [
      ok.length ? `Хандсан: ${ok.map((p) => `${p.label}${p.parsed ? ` (${p.parsed.ok ? `${p.parsed.records} бичлэг` : "задлалт амжилтгүй"})` : " (бүтэц л шинжилсэн)"}`).join("; ")}.` : "",
      d.pages.filter((p) => p.status !== "ok").length ? `Хандаагүй/алгассан: ${d.pages.filter((p) => p.status !== "ok").map((p) => `${p.label} — ${p.error}`).join("; ")}.` : "",
      `Бусад ${unverifiedLinks} хуудсыг зөвшөөрөгдөөгүй тул нээгээгүй.`,
    ].filter(Boolean).join(" "),
  });
  q.push({
    n: 3, question: "Цэс, формыг хуудас бүрийг гараар шалгахгүйгээр автоматаар илрүүлж болох уу?",
    answer: d.menus.length && ok.length ? "partial" : "unknown",
    text: d.menus.length
      ? `Нэвтэрсэн хуудсуудын HTML-ээс ${d.menus.length} цэсийн бүлэг, ${menuItems} цэсийн зүйл, ${d.links.length} өвөрмөц холбоос, ${d.forms.length} форм автоматаар илэрлээ. Гэхдээ зөвхөн зөвшөөрөгдсөн хуудсуудыг нээдэг тул бусад хуудсын доторх формыг илрүүлэхийн тулд админ тэдгээрийг BTGT_EXPLORER_PAGES-д баталгаажуулж нэмэх шаардлагатай (одоо ${d.explorerPagesConfigured}).`
      : "Цэс илэрсэнгүй. Цэс JavaScript-ээр үүсдэг эсвэл хуудсууд уншигдаагүй байж магадгүй; орон нутагт хөтөч ашиглан хянаж шалгах шаардлагатай.",
  });
  q.push({
    n: 4, question: "BTGT нь PHP формоороо шинэ бичлэгийг хэрхэн хүлээн авдгийг тодорхойлж чадах уу?",
    answer: entry.length ? "partial" : "unknown",
    text: entry.length
      ? `${entry.length} мэдээлэл оруулах/өөрчлөх форм илэрсэн: action, method, талбарын нэр, hidden талбар, CSRF шинжилгээг "Мэдээлэл оруулах боломж" хэсэгт харуулав. ${entry.filter((f) => f.action === null || f.orphan).length} нь хүсэлтээ JavaScript-ээр бүрдүүлдэг. Серверийн дүрэм, хариуны формат нь илгээж туршихгүйгээр тодорхойгүй хэвээр.`
      : "Шинжилсэн хуудсуудад мэдээлэл оруулах форм илрээгүй. Форм бүхий хуудсыг (жишээ нь шинэ захиалгын хуудас) хөтчөөр нээж, зөвхөн харуулдаг гэдгийг шалгаад BTGT_EXPLORER_PAGES-д нэмбэл бүтцийг нь шинжилнэ.",
  });
  q.push({
    n: 5, question: "HTTP-ээр шууд бичих интеграц техникийн хувьд боломжтой юу?",
    answer: "unknown",
    text: `Баталгаажаагүй. Энэ PoC production дээр ямар ч бичих хүсэлт илгээгээгүй (BTGT_WRITE_ENABLED=false). ${by("potential").length} форм энгийн HTML POST тул онолын хувьд боломжтой байж магадгүй, ${by("test-env").length} нь устгах/батлах төрлийн, ${by("insufficient").length} нь мэдээлэл хангалтгүй. Бодит боломжийг зөвхөн тест орчин эсвэл нийлүүлэгчийн API баримтаар баталгаажуулна.`,
  });
  q.push({
    n: 6, question: "Зарим үйлдэлд хөтөч суурьтай интеграц шаардлагатай юу?",
    answer: jsBuilt ? "partial" : "unknown",
    text: jsBuilt
      ? `Магадгүй. ${jsBuilt} хүсэлт/форм JavaScript-ээр (jQuery $.post/$.ajax г.м.) бүрдэж байна. Эдгээрийг HTTP-ээр давтахын тулд JS кодын логикийг бүрэн ойлгох, эсвэл хөтөч (Playwright) ашиглах шаардлагатай байж болно. Хөтөч суурьтай хувилбар cPanel дээр ажиллахгүй (Chromium шаардлагатай).`
      : "Одоогийн нотолгоогоор JavaScript-ээр бүрдсэн хүсэлт илрээгүй ч бүх хуудсыг шинжлээгүй тул тодорхойгүй.",
  });
  q.push({
    n: 7, question: "Эцэстээ BTGT-г зөвхөн backend болгон, хуучин интерфейсийг манай frontend-ээр солих боломжтой юу?",
    answer: parsedOk.length ? "partial" : "unknown",
    text: `Унших талд — ${parsedOk.length ? "тийм, баталгаажсан (шууд HTTP + parser)" : "баталгаажаагүй"}. Бичих талд — тодорхойгүй: тест орчин эсвэл албан ёсны API-гүйгээр бичих үйлдлийг найдвартай баталгаажуулах боломжгүй. HTML задлалт нь BTGT-ийн дизайн өөрчлөгдөхөд эвдэрч болзошгүй.`,
  });
  const formsOk = d.forms.filter((f) => f.fields.length > 0).length;
  q.push({
    n: 8, question: "Тодорхой тодорхойлсон, зөвшөөрөгдсөн хуудас, үйлдлүүдийн хэдэн хувийг амжилттай шинжилсэн бэ?",
    answer: attempted.length ? (ok.length === attempted.length ? "yes" : "partial") : "unknown",
    text: `Зөвшөөрөгдсөн ${attempted.length} хуудаснаас ${ok.length} (${pct(ok.length, attempted.length)}%) амжилттай уншигдсан, ${parsedOk.length} нь одоо байгаа parser-ээр бүрэн задлагдсан. Илэрсэн ${d.forms.length} формын ${formsOk}-ийн (${pct(formsOk, d.forms.length)}%) бүтцийг задалсан; бичих үйлдлийн 0%-ийг илгээж баталгаажуулсан. BTGT-ийн нийт хүрээ (бүх модуль, үйлдэл) тодорхойгүй тул системийн нийт хамрах хувийг тооцоогүй.`,
  });
  const blockers = [
    "Тест орчин байхгүй — production дээр бичих үйлдлийг туршихыг хориглосон.",
    "Албан ёсны API / баримт бичиг байхгүй — хариуны формат, бизнесийн дүрэм тодорхойгүй.",
    `${unverifiedLinks} хуудас зөвшөөрөгдөөгүй, ${writeLinks} холбоос өөрчлөлт хийж болзошгүй тул нээгээгүй.`,
    "GET хүсэлт ч гэсэн өгөгдөл өөрчилж болзошгүй (хуучин PHP систем) — хуудас бүрийг хүн баталгаажуулах шаардлагатай.",
    ...(jsBuilt ? ["Хүсэлтийн нэг хэсэг JavaScript-ээр бүрддэг."] : []),
    "HTML задлалт BTGT-ийн загварын өөрчлөлтөд эмзэг.",
  ];
  q.push({ n: 9, question: "Гол саад бэрхшээлүүд юу вэ?", answer: "partial", text: blockers.join(" ") });
  const recommendation = parsedOk.length
    ? "Хэсэгчилсэн интеграц: (1) унших талыг одоо байгаа шууд HTTP + parser аргаар үргэлжлүүлж, шаардлагатай дэлгэцүүдийг MariaDB-д импортлохгүйгээр харуулах; (2) бичих талын хувьд нийлүүлэгчээс албан ёсны API эсвэл тусдаа тест орчин хүсэх; (3) тэр болтол бичих үйлдлийг BTGT-ийн хуучин интерфейсээр хийсээр байх; (4) хөтөч суурьтай интеграцыг зөвхөн API байхгүй, тест орчинд баталгаажсан тохиолдолд, тусдаа серверт авч үзэх."
    : "Эхлээд BTGT холболтыг засаж, судалгааг дахин ажиллуулна уу. Одоогийн нотолгоогоор чиглэл тодорхойлох боломжгүй.";
  q.push({ n: 10, question: "Шууд, хэсэгчилсэн, хөтөч суурьтай, албан ёсны API эсвэл өөр архитектурын аль чиглэлээр үргэлжлүүлэх вэ?", answer: parsedOk.length ? "partial" : "unknown", text: recommendation });

  return {
    generatedAt: now.toISOString(),
    questions: q,
    confirmed: [
      ...parsedOk.map((p) => `${p.label}: шууд уншиж, задалсан (${p.parsed?.records ?? 0} бичлэг, ${p.durationMs} мс, DB импортгүй)`),
      ...d.forms.filter((f) => f.evidence === "verified-read").map((f) => `${f.module}: хайлтын форм (${f.method} ${f.action}) — зөвхөн унших нь баталгаажсан`),
      "Одоо байгаа нэвтрэлт, шифрлэгдсэн сесс, хүсэлтийн хязгаарлалтыг дахин ашиглав.",
    ],
    potential: by("potential").map((f) => `${f.module}: ${f.method} ${f.action} (${f.fields.length} талбар) — илгээж туршаагүй`),
    unverified: [
      ...d.pages.filter((p) => p.status !== "ok").map((p) => `${p.label}: ${p.error}`),
      ...parsedBad.map((p) => `${p.label}: ${p.parsed?.message}`),
      ...by("insufficient").map((f) => `${f.module}: хүсэлтийг JavaScript бүрдүүлдэг / мэдээлэл дутуу`),
      `${unverifiedLinks} зөвшөөрөгдөөгүй хуудас (нээгээгүй)`,
    ],
    vendor: [
      ...by("vendor").map((f) => `${f.module}: ${f.action ?? "JavaScript"} (файл хуулах г.м.)`),
      "Бичих үйлдлийн албан ёсны API эсвэл баримт бичиг",
      "Бизнесийн дүрэм (үнэ, үлдэгдэл, төлбөрийн тооцоо) ба хариуны формат",
    ],
    testEnv: [
      ...by("test-env").map((f) => `${f.module}: ${f.action ?? "JavaScript"} — устгах/батлах/цуцлах төрлийн`),
      "Бүх бичих үйлдлийн эцсийн баталгаажуулалт",
    ],
    limitations: [
      "HTML scraping: BTGT-ийн загвар өөрчлөгдөхөд parser шинэчлэх шаардлагатай.",
      "Нэг байгууллагын бүртгэлээр ажилладаг — тухайн бүртгэлийн эрхээр хязгаарлагдана.",
      "Хүсэлтийн завсар, хугацааны хязгаар, хариуны дээд хэмжээ (8 МБ) үйлчилнэ.",
      "Гадны JavaScript файлуудыг татаж шинжлээгүй (зөвхөн хуудсан доторх скрипт).",
    ],
    hosting: [
      "cPanel дээр ажиллана: холболт, судалгаа (Cheerio), шууд дата харах, тайлан экспорт — нэмэлт үйлчилгээ шаардлагагүй.",
      "Зөвхөн орон нутагт: Playwright/Chromium-оор JavaScript-ээр үүсдэг цэс, сүлжээний хүсэлтийг хянаж бичих (энэ PoC-д суулгаагүй).",
    ],
    recommendation,
  };
}
