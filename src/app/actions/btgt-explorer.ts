"use server";
// BTGT feasibility study (PoC) actions — administrator only, manual only.
// Reuses the existing BTGT client, encrypted session and request guards.
// Results are returned to the browser and NOT stored: no business rows, no
// raw HTML, no report in MariaDB. Only an audit / integration-log entry with
// counts is written. Production writes are disabled in code.
import { unstable_rethrow } from "next/navigation";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { AccessError } from "@/server/access";
import { rateLimit } from "@/server/rate-limit";
import { logIntegration } from "@/server/integration-log";
import { requireBtgt } from "@/server/btgt/permissions";
import { BtgtClient } from "@/server/btgt/client";
import { btgtEnv, missingConfig } from "@/server/btgt/config";
import { buildReport, pathTemplate, runDiscovery } from "@/server/btgt/explorer";
import { parseInvoice, parseShipmentList, parseShipmentOrders } from "@/server/btgt/parse";
import { orderColumns, orderKeys } from "@/lib/customer-orders";
import { toStoredPath } from "@/server/btgt/urls";
import { validateRange } from "@/server/btgt/sync";
import type { StudyResult } from "@/lib/btgt-feasibility";

const ROW_CAP = 300;
const MAX_DAYS: Record<PreviewModule, number> = { shipments: 7, "customer-orders": 3, "shipment-orders": 0, invoice: 0 };

export type PreviewModule = "shipments" | "customer-orders" | "shipment-orders" | "invoice";

export type PreviewResult =
  | {
      ok: true;
      module: PreviewModule;
      columns: string[];
      rows: (string | null)[][];
      /** Per-row drill-down: validated read-only path and the module it opens. */
      drill: ({ module: PreviewModule; path: string } | null)[];
      meta: [string, string][];
      warnings: string[];
      total: number;
      truncated: boolean;
      durationMs: number;
      httpStatus: number | null;
      source: string;
      requests: number;
      dbImport: false;
      at: string;
    }
  | { ok: false; message: string };

let studyRunning = false;

function friendly(e: unknown): string {
  if (e instanceof AccessError) return e.message;
  if (e instanceof Error && /^Btgt/.test(e.name)) return e.message;
  return "BTGT-ээс уншиж чадсангүй. Холболтоо шалгана уу.";
}

async function requireConnected(): Promise<string | null> {
  const missing = missingConfig();
  if (missing.length) return `Серверийн орчны хувьсагч дутуу: ${missing.join(", ")}`;
  const conn = await prisma.btgtConnection.findUnique({ where: { id: "default" }, select: { status: true } });
  return conn?.status === "CONNECTED" ? null : "Эхлээд Борлуулалтын шинжилгээ → Тохиргоо хэсгээс BTGT-тэй холбогдоно уу.";
}

/** Manual passive discovery + feasibility report. */
export async function btgtStudyAction(): Promise<{ ok: true; result: StudyResult } | { ok: false; message: string }> {
  try {
    const actor = await requireBtgt("btgt.manage");
    if (!rateLimit(`btgt-study:${actor.id}`, 3, 10 * 60_000)) return { ok: false, message: "Судалгааг 10 минутад 3-аас олон удаа ажиллуулахгүй. Түр хүлээнэ үү." };
    const problem = await requireConnected();
    if (problem) return { ok: false, message: problem };
    if (studyRunning) return { ok: false, message: "Өөр судалгаа явагдаж байна." };
    studyRunning = true;
    const started = Date.now();
    try {
      const env = btgtEnv();
      const discovery = await runDiscovery(new BtgtClient(env), env);
      const report = buildReport(discovery);
      const okPages = discovery.pages.filter((p) => p.status === "ok").length;
      await logIntegration({ integration: "BTGT", operation: "feasibility-study", level: "INFO", message: `Судалгаа: ${okPages}/${discovery.pages.length} хуудас, ${discovery.forms.length} форм`, durationMs: Date.now() - started });
      await audit(actor.id, "BTGT_FEASIBILITY_STUDY", "INTEGRATION", "BTGT", { pages: discovery.pages.length, okPages, forms: discovery.forms.length, requests: discovery.requests });
      return { ok: true, result: { discovery, report } };
    } finally {
      studyRunning = false;
    }
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false, message: friendly(e) };
  }
}

/** Bounded live read of one verified read-only module. Nothing is persisted. */
export async function btgtPreviewAction(input: { module: PreviewModule; from?: string; to?: string; path?: string }): Promise<PreviewResult> {
  try {
    const actor = await requireBtgt("btgt.manage");
    if (!rateLimit(`btgt-preview:${actor.id}`, 20, 60_000)) return { ok: false, message: "Түр хүлээгээд дахин уншина уу." };
    const mod = input?.module;
    if (!mod || !(mod in MAX_DAYS)) return { ok: false, message: "Модуль буруу." };
    const problem = await requireConnected();
    if (problem) return { ok: false, message: problem };

    let from = "";
    let to = "";
    let path = "";
    if (mod === "shipments" || mod === "customer-orders") {
      from = String(input.from ?? "");
      to = String(input.to ?? "");
      const err = validateRange(from, to);
      if (err) return { ok: false, message: err };
      const days = (Date.parse(to) - Date.parse(from)) / 86400_000 + 1;
      if (days > MAX_DAYS[mod]) return { ok: false, message: `Судалгааны үед хамгийн ихдээ ${MAX_DAYS[mod]} хоног сонгоно.` };
    } else {
      // Only a path the verified pages produced; re-validated by the URL guard.
      path = toStoredPath(String(input.path ?? "")) ?? "";
      const re = mod === "shipment-orders" ? /\/shopclosedorderlist\//i : /\/vieworder\//i;
      if (!path || !re.test(path)) return { ok: false, message: "Зөвшөөрөгдсөн унших хаяг биш." };
    }

    const env = btgtEnv();
    const client = new BtgtClient(env);
    const started = Date.now();
    const base = { ok: true as const, module: mod, meta: [] as [string, string][], warnings: [] as string[], dbImport: false as const };
    const finish = (columns: string[], all: (string | null)[][], drill: ({ module: PreviewModule; path: string } | null)[], source: string, extra: Partial<typeof base> = {}): PreviewResult => ({
      ...base, ...extra, columns, rows: all.slice(0, ROW_CAP), drill: drill.slice(0, ROW_CAP), total: all.length, truncated: all.length > ROW_CAP,
      durationMs: Date.now() - started, httpStatus: client.http.lastStatus, source, requests: client.requests, at: new Date().toISOString(),
    });
    let result: PreviewResult;
    if (mod === "shipments") {
      const rows = parseShipmentList(await client.shipmentList(from, to), env);
      result = finish(
        ["Ачилт", "Огноо", "Борлуулагч", "Захиалгын дүн", "Хүргэлтийн дүн", "Салбар", "Машин", "Жолооч", "Түгжээ"],
        rows.map((r) => [r.externalId, r.shipDate, r.salesperson, r.orderAmount, r.deliveryAmount, r.branch, r.vehicle, r.driver, r.locked === null ? null : r.locked ? "Түгжсэн" : "Нээлттэй"]),
        rows.map((r) => (r.detailPath ? { module: "shipment-orders", path: r.detailPath } : null)),
        "POST /index.php/home/index/ClosedOrderList (баталгаажсан хайлт)",
      );
    } else if (mod === "customer-orders") {
      const rows = await client.customerOrders(from, to);
      result = finish(orderKeys.map((k) => orderColumns[k]), rows.map((r) => orderKeys.map((k) => r[k] || null)), rows.map(() => null), "GET/POST /index.php/home/index/OrderListShop2/{id}/{id} (баталгаажсан хайлт)");
    } else if (mod === "shipment-orders") {
      const rows = parseShipmentOrders(await client.page(path), env);
      result = finish(
        ["Захиалга", "Огноо", "Падаан", "Харилцагч", "Код", "Захиалга авсан ХТ", "Борлуулагч", "Төлбөр", "Захиалгын дүн", "Хүргэсэн дүн", "Буцаалт", "Төлөв"],
        rows.map((r) => [r.externalId, r.orderDate, r.invoiceNumber, r.customerName, r.customerCode, r.orderTaker, r.deliveryPerson, r.paymentMethod, r.orderAmount, r.deliveredAmount, r.returnAmount, r.status]),
        rows.map((r) => ({ module: "invoice", path: r.viewPath })),
        `GET ${pathTemplate(new URL(path, env.baseUrl))}`,
      );
    } else {
      const inv = parseInvoice(await client.page(path));
      result = finish(
        ["№", "Бараа", "Код", "Савлагаа", "Хайрцаг", "Задгай", "Нийт тоо", "Нэгж үнэ", "Дүн"],
        inv.lines.map((l) => [String(l.lineNo), l.productName, l.productCode, l.packageSize, l.boxQty, l.looseQty, l.totalQty, l.unitPrice, l.lineTotal]),
        inv.lines.map(() => null),
        `GET ${pathTemplate(new URL(path, env.baseUrl))}`,
        {
          meta: ([
            ["Падааны дугаар", inv.invoiceNumber], ["Огноо", inv.invoiceAt?.toISOString() ?? null], ["Төлбөр", inv.paymentMethod],
            ["Харилцагч", inv.customerName], ["Хаяг", inv.customerAddress], ["Борлуулагч", inv.deliveryPerson],
            ["Нийт тоо (мөрүүдээс)", inv.totalQty], ["Нийт дүн (мөрүүдээс)", inv.totalAmount],
          ] as [string, string | null][]).filter((p): p is [string, string] => Boolean(p[1])),
          warnings: inv.warnings,
        },
      );
    }
    await audit(actor.id, "BTGT_FEASIBILITY_PREVIEW", "INTEGRATION", "BTGT", { module: mod, rows: result.ok ? result.total : 0 });
    return result;
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false, message: friendly(e) };
  }
}
