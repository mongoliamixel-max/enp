// BTGT feasibility study (PoC): passive explorer, request guard and report.
// Synthetic fixtures only; no real BTGT request is ever made.
import { beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { CookieJar } from "tough-cookie";
import { btgtEnv, explorerPages } from "@/server/btgt/config";
import { safeUrl, BtgtUrlError } from "@/server/btgt/urls";
import { BtgtClient } from "@/server/btgt/client";
import { analyzePage, buildReport, classifyHref, pathTemplate, runDiscovery } from "@/server/btgt/explorer";
import { studyMarkdown } from "@/lib/btgt-feasibility";

const fx = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures/btgt", name), "utf8");

// Synthetic layout: menu, a verified search form, a data-entry form with a
// hidden token, a destructive link and jQuery calls. Fictitious values.
const LAYOUT = `<!DOCTYPE html><html><head><title>Хаагдсан ачилт</title><meta name="csrf-token" content="SECRET-META-TOKEN"></head><body>
<nav class="sidebar"><ul>
  <li><a href="#">Борлуулалт</a><ul>
    <li><a href="/index.php/home/index/ClosedOrderList">Хаагдсан ачилт</a></li>
    <li><a href="/index.php/home/index/NewOrder">Шинэ захиалга</a></li>
  </ul></li>
  <li><a href="#">Агуулах</a><ul>
    <li><a href="/index.php/stock/index/Balance?wh=3">Үлдэгдэл</a></li>
    <li><a href="/index.php/stock/index/deleteMove/55">Хөдөлгөөн устгах</a></li>
  </ul></li>
  <li><a href="/index.php/home/index/Dashboard">Нүүр</a></li>
</ul></nav>
<form method="post" action="/index.php/home/index/ClosedOrderList">
  <input name="searchdate" type="date"><input name="searchdate2" type="date"><input type="hidden" name="closeId" value="0">
  <input type="submit" name="search" value="Хайх">
</form>
<form method="post" action="/index.php/shop/index/saveOrder" onsubmit="return checkOrder()">
  <input type="hidden" name="_token" value="SECRET-HIDDEN-VALUE">
  <select name="customer_id" required><option value="1">A</option><option value="2">B</option></select>
  <input name="qty" required><input name="note">
  <button type="submit">Хадгалах</button>
</form>
<input name="quick_code" id="q"><button onclick="quickAdd(1)">Нэмэх</button>
<table id="closeList"><thead><tr><th>№</th><th>Огноо</th></tr></thead><tbody><tr><td>1</td><td>2026-12-01</td></tr></tbody></table>
<ul class="pagination"><li><a href="?page=2">2</a></li></ul>
<script src="/assets/app.js"></script>
<script>
  function quickAdd(id){ $.post('/index.php/ajax/index/addItem', {id: id}); }
  $.ajax({ url: '/index.php/ajax/index/stockInfo', type: 'GET' });
  var u = base + '/index.php/x';
</script>
</body></html>`;

function setEnv() {
  process.env.BTGT_BASE_URL = "https://app.gps.mn";
  process.env.BTGT_ALLOWED_HOSTS = "";
  process.env.BTGT_USERNAME = "test-user";
  process.env.BTGT_PASSWORD = "test-pass-secret";
  process.env.BTGT_REQUEST_DELAY_MS = "0";
  process.env.BTGT_SESSION_ENCRYPTION_KEY = "test-only-session-key";
  process.env.BTGT_EXPLORER_PAGES = "";
  process.env.BTGT_WRITE_ENABLED = "";
}

describe("BTGT судалгаа: URL хамгаалалт", () => {
  beforeEach(setEnv);

  it("BTGT_EXPLORER_PAGES: зөвхөн яг зам, query/.. хориглоно, ихдээ 10", () => {
    expect(explorerPages("/a/B, /c?x=1, d, /e/../f, /g#h, /ok")).toEqual(["/a/b", "/ok"]);
    expect(explorerPages(Array.from({ length: 15 }, (_, i) => `/p${i}`).join(","))).toHaveLength(10);
  });

  it("explore: баталгаажсан унших хуудас + админы яг зам, бусдыг хориглоно", () => {
    process.env.BTGT_EXPLORER_PAGES = "/index.php/home/index/NewOrder,/index.php/home/index/deleteAll";
    const env = btgtEnv();
    expect(safeUrl("/index.php/home/index/ClosedOrderList", "explore", env).pathname).toBe("/index.php/home/index/ClosedOrderList");
    expect(safeUrl("/index.php/home/index/NewOrder", "explore", env).pathname).toBe("/index.php/home/index/NewOrder");
    expect(() => safeUrl("/index.php/home/index/NewOrder?x=1", "explore", env)).toThrow(BtgtUrlError);
    expect(() => safeUrl("/index.php/home/index/NewOrder/5", "explore", env)).toThrow(BtgtUrlError);
    expect(() => safeUrl("/index.php/home/index/deleteAll", "explore", env)).toThrow(BtgtUrlError);
    expect(() => safeUrl("/index.php/home/index/Other", "explore", env)).toThrow(BtgtUrlError);
    // The study list never widens the normal sync ("read") guard.
    expect(() => safeUrl("/index.php/home/index/NewOrder", "read", env)).toThrow(BtgtUrlError);
  });

  it("explore горимд POST/форм илгээхийг fetch-ээс ӨМНӨ хориглоно", async () => {
    let calls = 0;
    const client = new BtgtClient(btgtEnv(), async () => { calls++; return new Response("x"); }, new CookieJar(), false);
    await expect(client.http.request("/index.php/home/index/ClosedOrderList", { purpose: "explore", method: "POST", form: { a: "1" } })).rejects.toBeInstanceOf(BtgtUrlError);
    await expect(client.http.request("/index.php/home/index/ClosedOrderList", { purpose: "explore", form: { a: "1" } })).rejects.toBeInstanceOf(BtgtUrlError);
    expect(calls).toBe(0);
  });

  it("BTGT_WRITE_ENABLED=true байсан ч бичих нь унтраалттай", () => {
    process.env.BTGT_WRITE_ENABLED = "true";
    const env = btgtEnv();
    expect(env.writeEnabled).toBe(false);
    expect(env.writeRequested).toBe(true);
  });
});

describe("BTGT судалгаа: хуудасны идэвхгүй шинжилгээ", () => {
  beforeEach(setEnv);

  it("загвар зам нь ID, огноо, query утгыг нууна", () => {
    expect(pathTemplate(new URL("https://app.gps.mn/index.php/shop/index/ViewOrder/123/2026-12-01?a=5&b=x"))).toBe("/index.php/shop/index/ViewOrder/{id}/{date}?a={v}&b={v}");
  });

  it("холбоосыг нээлгүйгээр ангилна", () => {
    const base = "https://app.gps.mn/index.php/home/index/ClosedOrderList";
    expect(classifyHref("/index.php/home/index/ShopClosedOrderList/1/2", base).kind).toBe("approved-read");
    expect(classifyHref("/index.php/home/index/unlockList/5", base).kind).toBe("potential-write");
    expect(classifyHref("/index.php/home/index/NewOrder", base).kind).toBe("potential-write");
    expect(classifyHref("/index.php/stock/index/Balance", base).kind).toBe("unverified");
    expect(classifyHref("javascript:void(0)", base).kind).toBe("javascript");
    expect(classifyHref("https://evil.example/x", base).kind).toBe("external");
  });

  it("цэс, хүснэгт, форм, JS endpoint-ыг илрүүлж, нууц утгыг гаргахгүй", () => {
    const a = analyzePage(LAYOUT, "https://app.gps.mn/index.php/home/index/ClosedOrderList", "Ачилт");
    expect(a.title).toBe("Хаагдсан ачилт");
    expect(a.menus.map((m) => m.label)).toEqual(expect.arrayContaining(["Борлуулалт", "Агуулах"]));
    expect(a.tables[0]).toMatchObject({ selector: "table#closeList", headers: ["№", "Огноо"], rowCount: 1 });
    expect(a.pagination.length).toBeGreaterThan(0);

    const search = a.forms.find((f) => f.action === "/index.php/home/index/ClosedOrderList")!;
    expect(search).toMatchObject({ purpose: "search", evidence: "verified-read", feasibility: "feasible" });

    const save = a.forms.find((f) => f.action === "/index.php/shop/index/saveOrder")!;
    expect(save).toMatchObject({ purpose: "data-entry", evidence: "potential-write", method: "POST", risk: "high" });
    expect(save.feasibility).not.toBe("feasible");
    expect(save.requiredFields).toEqual(["customer_id", "qty"]);
    expect(save.hiddenFields).toEqual(["_token"]);
    expect(save.csrfFields).toContain("_token");
    expect(save.fields.find((f) => f.name === "customer_id")?.optionCount).toBe(2);

    const orphan = a.forms.find((f) => f.orphan)!;
    expect(orphan.action).toBeNull();
    expect(orphan.feasibility).toBe("insufficient");

    expect(a.scriptRefs).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "ajax", method: "POST", template: "/index.php/ajax/index/addItem", evidence: "potential-write" }),
      expect.objectContaining({ kind: "ajax", method: "GET", template: "/index.php/ajax/index/stockInfo", evidence: "unknown" }),
      expect.objectContaining({ kind: "script-src", template: "/assets/app.js" }),
    ]));
    expect(a.handlerFunctions).toEqual(expect.arrayContaining(["checkOrder", "quickAdd"]));
    const json = JSON.stringify(a);
    expect(json).not.toContain("SECRET-HIDDEN-VALUE");
    expect(json).not.toContain("SECRET-META-TOKEN");
    expect(json).not.toContain("/55");
  });
});

describe("BTGT судалгаа: зөвхөн зөвшөөрөгдсөн хүсэлт", () => {
  beforeEach(setEnv);

  it("илэрсэн холбоосыг нээхгүй, баталгаажаагүй POST илгээхгүй, тайлан бичихийг баталгаажсан гэж хэлэхгүй", async () => {
    const seen: string[] = [];
    const shipments = fx("closed-order-list.html").replace("<body>", `<body>${LAYOUT.slice(LAYOUT.indexOf("<nav"), LAYOUT.indexOf("</nav>") + 6)}`);
    const fetchImpl = async (url: string, init: RequestInit) => {
      const u = new URL(url);
      seen.push(`${init.method} ${u.pathname}`);
      if (/ShopClosedOrderList/i.test(u.pathname)) return new Response(fx("shop-closed-order-list.html"));
      if (/ViewOrder/i.test(u.pathname)) return new Response(fx("invoice.html"));
      if (/OrderListShop2/.test(u.pathname)) return new Response("<html><body><p>no table</p></body></html>");
      return new Response(shipments);
    };
    const env = { ...btgtEnv(), delayMs: 0 };
    const client = new BtgtClient(env, fetchImpl, new CookieJar(), false);
    const d = await runDiscovery(client, env, new Date("2026-12-23T04:00:00Z"));

    // Only GETs of verified read pages; no discovered link (NewOrder, Balance, deleteMove, unlockList, Padaan) was requested.
    expect(seen.every((s) => s.startsWith("GET "))).toBe(true);
    expect(seen.some((s) => /NewOrder|Balance|deleteMove|unlock|Padaan|Dashboard/i.test(s))).toBe(false);
    expect(d.pages.map((p) => p.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(d.pages.find((p) => p.key === "closed-order-list")?.parsed).toMatchObject({ ok: true, records: 2 });
    expect(d.pages.find((p) => p.key === "customer-orders")?.parsed?.ok).toBe(false);
    expect(d.pages.find((p) => p.key === "view-order")?.parsed?.ok).toBe(true);
    expect(d.modules).toEqual(expect.arrayContaining(["Борлуулалт", "Агуулах"]));
    expect(d.requests).toBe(seen.length);

    const report = buildReport(d, new Date("2026-12-23T04:00:00Z"));
    expect(report.questions).toHaveLength(10);
    expect(report.questions[0].answer).toBe("yes");
    expect(report.questions[4].answer).toBe("unknown"); // Q5: direct write never "verified"
    expect(report.questions[7].text).toContain("нийт хамрах хувийг тооцоогүй");
    const md = studyMarkdown({ discovery: d, report });
    expect(md).toContain("BTGT_WRITE_ENABLED=false");
    expect(md).not.toContain("test-pass-secret");
  });
});
