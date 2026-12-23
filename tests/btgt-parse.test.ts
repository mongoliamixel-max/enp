// BTGT parsers, number parsing, URL guard, cookie session, crypto and channel
// resolution. Sanitized fixtures only; no real BTGT request is ever made.
import { beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { CookieJar } from "tough-cookie";
import { parseAmount, parseQty } from "@/server/btgt/numbers";
import { looksLikeLoginPage, parseInvoice, parseLoginForm, parseShipmentList, parseShipmentOrders, parseUbDateTime } from "@/server/btgt/parse";
import { safeUrl, toStoredPath, BtgtUrlError } from "@/server/btgt/urls";
import { BtgtHttp, BtgtRateLimitError, BtgtSessionExpiredError, retryAfterMs, type FetchImpl } from "@/server/btgt/http";
import { BtgtClient, BtgtLoginError } from "@/server/btgt/client";
import { btgtEnv } from "@/server/btgt/config";
import { decryptText, encryptText } from "@/server/btgt/crypto";
import { effectiveAssignment, resolveChannel } from "@/server/btgt/classify";
import { dateWindows, validateRange } from "@/server/btgt/sync";
import { redact } from "@/server/env";

const fx = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures/btgt", name), "utf8");

function setEnv() {
  process.env.BTGT_BASE_URL = "https://app.gps.mn";
  process.env.BTGT_ALLOWED_HOSTS = "";
  process.env.BTGT_USERNAME = "test-user";
  process.env.BTGT_PASSWORD = "test-pass-secret";
  process.env.BTGT_LOGIN_URL = "/index.php/home/login";
  process.env.BTGT_USERNAME_FIELD = "user_name";
  process.env.BTGT_PASSWORD_FIELD = "user_pass";
  process.env.BTGT_REQUEST_DELAY_MS = "0";
  process.env.BTGT_SESSION_ENCRYPTION_KEY = "test-only-session-key";
}

describe("BTGT тоо задлах", () => {
  it("мянгатын таслал, зай, валют, аравтын бутархай", () => {
    expect(parseAmount("102,400")).toBe("102400");
    expect(parseAmount("1,234,567")).toBe("1234567");
    expect(parseAmount("1 234.50 ₮")).toBe("1234.5");
    expect(parseAmount("12,5")).toBe("12.5");
    expect(parseAmount("1,234.75")).toBe("1234.75");
    expect(parseAmount("-5,000")).toBe("-5000");
    expect(parseAmount("(300)")).toBe("-300");
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("—")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseQty("")).toBe("0");
    // decimal-safe: no float artefacts
    expect(parseAmount("0.1")).toBe("0.1");
  });

  it("Улаанбаатарын цагийг UTC болгоно", () => {
    expect(parseUbDateTime("2026-12-20 18:30:00")?.toISOString()).toBe("2026-12-20T10:30:00.000Z");
    expect(parseUbDateTime("буруу")).toBeNull();
  });
});

describe("Падаан (ViewOrder) задлах", () => {
  it("6 бүтээгдэхүүн, нийт 14 ширхэг, 102 400₮ — #print2x/#print_pos давхардуулахгүй", () => {
    const inv = parseInvoice(fx("invoice.html"));
    expect(inv.lines).toHaveLength(6);
    expect(inv.totalQty).toBe("14");
    expect(inv.totalAmount).toBe("102400");
    expect(inv.printedQty).toBe("14");
    expect(inv.printedAmount).toBe("102400");
    expect(inv.warnings).toEqual([]);
    expect(new Set(inv.lines.map((l) => l.productCode)).size).toBe(6);
  });

  it("нийт тоо = 'Нийт тоо' багана (савлагаа + хайрцаг + задгай-г нэмэхгүй)", () => {
    const inv = parseInvoice(fx("invoice.html"));
    const water = inv.lines.find((l) => l.productCode === "P-1004")!;
    expect(water).toMatchObject({ packageSize: "4", boxQty: "1", looseQty: "0", totalQty: "4", unitPrice: "4200", lineTotal: "16800" });
  });

  it("толгойн мэдээлэл ба POS баркод", () => {
    const inv = parseInvoice(fx("invoice.html"));
    expect(inv.invoiceNumber).toBe("ТЕСТ-000123");
    expect(inv.paymentMethod).toBe("Бэлэн");
    expect(inv.customerName).toBe("Тест дэлгүүр №1");
    expect(inv.organization).toBe("Жишээ Дистрибьюшн ХХК");
    expect(inv.deliveryPerson).toBe("Тест Борлуулагч");
    expect(inv.invoiceAt?.toISOString()).toBe("2026-12-20T02:42:05.000Z");
    expect(inv.lines.find((l) => l.productCode === "P-1001")?.barcode).toBe("4900000000017");
    expect(inv.lines.find((l) => l.productCode === "P-1003")?.barcode).toBeNull();
  });

  it("#print2x-г canonical гэж үзвэл тест унана (хамгаалалт)", () => {
    // If the parser counted every table.list, quantities would double.
    const doubled = fx("invoice.html").replace('<div id="print2x">', '<div id="print1x-copy">');
    expect(parseInvoice(doubled).totalQty).toBe("14");
    const noCanonical = fx("invoice.html").replace('id="print1x"', 'id="other"');
    expect(() => parseInvoice(noCanonical)).toThrow(/print1x/);
  });

  it("зөрүүтэй нийт дүнг анхааруулна", () => {
    const bad = fx("invoice.html").replace("<td>102,400</td></tr>\n    </table>", "<td>999,999</td></tr>\n    </table>");
    expect(parseInvoice(bad).warnings.join(" ")).toMatch(/зөрүүтэй/);
  });
});

describe("Ачилтын жагсаалт (ClosedOrderList)", () => {
  beforeEach(setEnv);

  it("arg/sid/closeDate ба багануудыг толгойгоор нь уншина", () => {
    const rows = parseShipmentList(fx("closed-order-list.html"));
    expect(rows).toHaveLength(2); // the totals row is skipped
    expect(rows[0]).toMatchObject({
      externalId: "5001",
      sourceSalesId: "77",
      salesperson: "Тест Борлуулагч",
      shipDate: "2026-12-20",
      orderAmount: "1250000",
      ton: "0.85",
      boxQty: "40",
      productQty: "480",
      deliveryAmount: "1180500",
      branch: "Төв салбар",
      closingEmployee: "Тест Хаагч",
      distributor: "Жишээ Дистрибьюшн",
      driver: "Тест Жолооч",
      locked: true,
      detailPath: "/index.php/home/index/ShopClosedOrderList/5001/77",
    });
    expect(rows[0].closedAt?.toISOString()).toBe("2026-12-20T10:30:00.000Z");
  });

  it("түгжих/тайлах болон гадны холбоосыг хэзээ ч хадгалахгүй", () => {
    const rows = parseShipmentList(fx("closed-order-list.html"));
    const all = rows.flatMap((r) => r.links.map((l) => l.path)).join(" ");
    expect(all).not.toMatch(/lock|unlock|evil/i);
    // Padaan is not a verified read-only route either.
    expect(rows[0].links.map((l) => l.type)).toEqual(["жагсаалт"]);
  });

  it("хүснэгтгүй хуудсыг алдаа гэж үзнэ", () => {
    expect(() => parseShipmentList("<html><body>Нэвтэрнэ үү</body></html>")).toThrow(/closeList/);
  });
});

describe("Ачилтын захиалгууд (ShopClosedOrderList)", () => {
  beforeEach(setEnv);

  it("'Захиалга авсан ХТ' ба 'Борлуулагч' тусдаа", () => {
    const rows = parseShipmentOrders(fx("shop-closed-order-list.html"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      externalId: "900001",
      orderDate: "2026-12-20",
      invoiceNumber: "ТЕСТ-000123",
      customerCode: "C-001",
      customerName: "Тест дэлгүүр №1",
      orderTaker: "Тест ХТ",
      deliveryPerson: "Тест Борлуулагч",
      paymentMethod: "Бэлэн",
      orderAmount: "102400",
      deliveredAmount: "102400",
      returnAmount: "0",
      viewPath: "/index.php/shop/index/ViewOrder/900001/2026-12-20",
    });
    expect(rows[1]).toMatchObject({ orderAmount: "50000", deliveredAmount: "45000", returnAmount: "5000" });
  });
});

describe("Зөвшөөрөгдсөн хаяг (SSRF / зөвхөн унших)", () => {
  beforeEach(setEnv);

  it("зөвхөн HTTPS + app.gps.mn + унших зам", () => {
    expect(safeUrl("/index.php/home/index/ClosedOrderList").toString()).toBe("https://app.gps.mn/index.php/home/index/ClosedOrderList");
    expect(() => safeUrl("http://app.gps.mn/index.php/home/index/ClosedOrderList")).toThrow(BtgtUrlError);
    expect(() => safeUrl("https://evil.example.com/index.php/home/index/ClosedOrderList")).toThrow(BtgtUrlError);
    expect(() => safeUrl("https://app.gps.mn.evil.com/index.php/shop/index/ViewOrder/1/2026-01-01")).toThrow(BtgtUrlError);
    expect(() => safeUrl("https://user:pw@app.gps.mn/index.php/shop/index/ViewOrder/1/2026-01-01")).toThrow(BtgtUrlError);
    expect(() => safeUrl("/index.php/home/index/lockList/1")).toThrow(BtgtUrlError);
    expect(() => safeUrl("/index.php/home/index/unlockList/1")).toThrow(BtgtUrlError);
    expect(() => safeUrl("/index.php/shop/index/deleteOrder/1")).toThrow(BtgtUrlError);
    expect(() => safeUrl("/index.php/shop/index/ViewOrder/../../admin")).toThrow(BtgtUrlError);
    expect(toStoredPath("javascript:alert(1)")).toBeNull();
    expect(toStoredPath("/index.php/shop/index/ViewOrder/5/2026-12-20?x=1#frag")).toBe("/index.php/shop/index/ViewOrder/5/2026-12-20?x=1");
  });
});

/** A tiny fake BTGT server for the HTTP layer. */
function fakeServer(routes: Record<string, (init: RequestInit, url: URL) => Response>) {
  const calls: { url: string; method: string; cookie: string; ajax?: string; origin?: string; body: string }[] = [];
  const impl: FetchImpl = async (u, init) => {
    const url = new URL(u);
    const h = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url: url.pathname, method: init.method ?? "GET", cookie: h.Cookie ?? "", ajax: h["X-Requested-With"], origin: h.Origin, body: String(init.body ?? "") });
    const r = routes[`${init.method ?? "GET"} ${url.pathname}`];
    return r ? r(init, url) : new Response("not found", { status: 404 });
  };
  return { impl, calls };
}

const html = (body: string, headers: Record<string, string> = {}, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...headers } });

describe("Cookie сесс ба чиглүүлэлт", () => {
  beforeEach(setEnv);

  function automatic() {
    delete process.env.BTGT_LOGIN_URL;
    delete process.env.BTGT_USERNAME_FIELD;
    delete process.env.BTGT_PASSWORD_FIELD;
    return btgtEnv();
  }

  it("blocks data writes and never replays a search POST on redirect", async () => {
    const path = "/index.php/home/index/ClosedOrderList";
    const srv = fakeServer({
      ["POST " + path]: () => new Response(null, { status: 307, headers: { Location: path } }),
    });
    const client = new BtgtClient(btgtEnv(), srv.impl, new CookieJar(), false);
    await expect(client.http.request(path, { method: "POST", form: { save: "1" } })).rejects.toThrow();
    expect(srv.calls).toHaveLength(0);
    await expect(client.shipmentList("2026-12-22", "2026-12-22")).rejects.toThrow(/Чиглүүлэлтийг/);
    expect(srv.calls).toHaveLength(1);
  });

  it("discovers the redirected form, retains hidden fields and sends only the login button", async () => {
    const env = automatic();
    expect(env).toMatchObject({ usernameField: "username", passwordField: "password" });
    const srv = fakeServer({
      "GET /": () => new Response(null, { status: 302, headers: { Location: "/account/start" } }),
      "GET /account/start": () => html(`<form><input name="search"></form>
        <form method="POST" action="check"><input type="hidden" name="_csrf" value="abc">
        <input name="email" type="email"><input type="password" name="secret">
        <button name="op" value="reset">Reset</button><button name="op" value="login">Login</button></form>`),
      "POST /account/check": () => html("ok"),
      "GET /index.php/home/index/ClosedOrderList": () => html(fx("closed-order-list.html")),
    });
    await new BtgtClient(env, srv.impl, undefined, false).login();
    expect(Object.fromEntries(new URLSearchParams(srv.calls[2].body))).toEqual({
      _csrf: "abc", email: env.username, secret: env.password, op: "login",
    });
  });

  it("recognizes BTGT standalone inputs and the known AJAX payload", async () => {
    const srv = fakeServer({
      "GET /": () => html(`<input name=username><input type=password name=password>
        <script>var status_page = '/index.php/ajax/index/login';
        $.post(status_page ,{u:user,p:pass,a:alogin}, callback)</script>`),
      "POST /index.php/ajax/index/login": () => html('{"success":1}'),
      "GET /index.php/home/index/ClosedOrderList": () => html(fx("closed-order-list.html")),
    });
    await new BtgtClient(automatic(), srv.impl, undefined, false).login();
    expect(srv.calls[1]).toMatchObject({ ajax: "XMLHttpRequest", origin: "https://app.gps.mn" });
    expect(srv.calls[1].body).toBe("a=&u=test-user&p=test-pass-secret");
  });

  it("rejects a generic HTTP 200 after login", async () => {
    const srv = fakeServer({
      "GET /": () => html(fx("login.html")),
      "POST /index.php/home/login/check": () => html("ok"),
      "GET /index.php/home/index/ClosedOrderList": () => html("<p>denied</p>"),
    });
    await expect(new BtgtClient(automatic(), srv.impl, undefined, false).login()).rejects.toThrow(/closeList/);
  });

  it.each(['action="https://other.example/login"', 'method="get"', 'id="mfa"'])("stops before sending credentials for %s", async (attr) => {
    const srv = fakeServer({ "GET /": () => html(`<form ${attr}><input name="u"><input type="password" name="p"></form>`) });
    const env = automatic();
    env.allowedHosts.push("other.example");
    await expect(new BtgtClient(env, srv.impl, undefined, false).login()).rejects.toThrow();
    expect(srv.calls).toHaveLength(1);
  });

  it("Set-Cookie-г хадгалж, зөвхөн тохирох хаяг руу илгээнэ; чиглүүлэлтийг шалгана", async () => {
    const srv = fakeServer({
      "GET /index.php/home/login": () => html(fx("login.html"), { "Set-Cookie": "PHPSESSID=abc123; Path=/; Secure; HttpOnly" }),
      "POST /index.php/home/login/check": () => new Response(null, { status: 302, headers: { Location: "/index.php/home/index/ClosedOrderList", "Set-Cookie": "auth=ok; Path=/index.php; Secure" } }),
      "GET /index.php/home/index/ClosedOrderList": () => html(fx("closed-order-list.html")),
      "POST /index.php/home/index/ClosedOrderList": () => html(fx("closed-order-list.html")),
    });
    const c = new BtgtClient(btgtEnv(), srv.impl, undefined, false);
    await c.login();
    const post = srv.calls.find((x) => x.method === "POST")!;
    expect(post.cookie).toBe("PHPSESSID=abc123");
    expect(post.body).toContain("csrf_token=tok-123");
    expect(post.body).toContain("user_name=test-user");
    // after the 302 the follow-up is a GET with both cookies
    const follow = srv.calls[2];
    expect(follow).toMatchObject({ method: "GET", url: "/index.php/home/index/ClosedOrderList" });
    expect(follow.cookie).toContain("auth=ok");
    const list = await c.shipmentList("2026-12-01", "2026-12-23");
    expect(parseShipmentList(list)).toHaveLength(2);
    const search = srv.calls.at(-1)!;
    expect(search.body).toBe("searchdate=2026-12-01&searchdate2=2026-12-23&closeId=0&search=%D0%A5%D0%B0%D0%B9%D1%85");
  });

  it("гадны хост руу чиглүүлэлтийг дагахгүй", async () => {
    const srv = fakeServer({
      "GET /index.php/shop/index/ViewOrder/1/2026-12-20": () => new Response(null, { status: 302, headers: { Location: "https://evil.example.com/steal" } }),
    });
    const http = new BtgtHttp(btgtEnv(), srv.impl, new CookieJar());
    await expect(http.request("/index.php/shop/index/ViewOrder/1/2026-12-20")).rejects.toThrow(/Чиглүүлэлтийг дагасангүй/);
    expect(srv.calls).toHaveLength(1);
  });

  it("өөр домэйны cookie-г хүлээж авахгүй", async () => {
    const srv = fakeServer({
      "GET /index.php/shop/index/ViewOrder/1/2026-12-20": () => html("<div>ok</div>", { "Set-Cookie": "x=1; Domain=evil.example.com; Path=/" }),
    });
    const http = new BtgtHttp(btgtEnv(), srv.impl, new CookieJar());
    await http.request("/index.php/shop/index/ViewOrder/1/2026-12-20");
    expect(await http.jar.getCookieString("https://app.gps.mn/")).toBe("");
  });

  it("сесс дууссаныг (нэвтрэх хуудас) таньж нэг удаа дахин нэвтэрнэ", async () => {
    let logins = 0;
    let served = 0;
    const srv = fakeServer({
      "GET /index.php/home/index/ClosedOrderList": () => html(fx("closed-order-list.html")),
      "GET /index.php/home/login": () => html(fx("login.html")),
      "POST /index.php/home/login/check": () => {
        logins++;
        return html("<html>Тавтай морил</html>", { "Set-Cookie": `PHPSESSID=s${logins}; Path=/; Secure` });
      },
      "GET /index.php/shop/index/ViewOrder/1/2026-12-20": () => (served++ === 0 ? new Response(null, { status: 302, headers: { Location: "/index.php/home/login" } }) : html(fx("invoice.html"))),
    });
    const c = new BtgtClient(btgtEnv(), srv.impl, new CookieJar(), false);
    const page = await c.page("/index.php/shop/index/ViewOrder/1/2026-12-20");
    expect(logins).toBe(1);
    expect(parseInvoice(page).lines).toHaveLength(6);
  });

  it("буруу нууц үг, CAPTCHA, талбарын нэр таарахгүй үед зогсоно (нууц үг мессежэд орохгүй)", async () => {
    const srv = fakeServer({
      "GET /index.php/home/login": () => html(fx("login.html")),
      "POST /index.php/home/login/check": () => html(fx("login.html")),
    });
    const c = new BtgtClient(btgtEnv(), srv.impl, undefined, false);
    const err = await c.login().catch((e) => e);
    expect(err).toBeInstanceOf(BtgtLoginError);
    expect(String(err.message)).not.toContain("test-pass-secret");

    const captcha = fakeServer({ "GET /index.php/home/login": () => html(fx("login.html").replace("</form>", '<div class="g-recaptcha"></div></form>')) });
    await expect(new BtgtClient(btgtEnv(), captcha.impl, undefined, false).login()).rejects.toThrow(/CAPTCHA/);

    process.env.BTGT_USERNAME_FIELD = "username";
    const wrong = fakeServer({ "GET /index.php/home/login": () => html(fx("login.html")) });
    const e2 = await new BtgtClient(btgtEnv(), wrong.impl, undefined, false).login().catch((e) => e);
    expect(e2.message).toMatch(/талбарын нэр/);
    expect(e2.detectedFields).toContain("user_name (text)");
    expect(wrong.calls.filter((x) => x.method === "POST")).toHaveLength(0);
  });

  it("429 + Retry-After; 401 = сесс дууссан", async () => {
    const srv = fakeServer({
      "GET /index.php/shop/index/ViewOrder/1/2026-12-20": () => new Response("slow down", { status: 429, headers: { "Retry-After": "120" } }),
      "GET /index.php/shop/index/ViewOrder/2/2026-12-20": () => new Response("no", { status: 401 }),
    });
    const http = new BtgtHttp(btgtEnv(), srv.impl);
    const e = await http.request("/index.php/shop/index/ViewOrder/1/2026-12-20").catch((x) => x);
    expect(e).toBeInstanceOf(BtgtRateLimitError);
    expect(e.retryAfterMs).toBe(120_000);
    await expect(http.request("/index.php/shop/index/ViewOrder/2/2026-12-20")).rejects.toBeInstanceOf(BtgtSessionExpiredError);
    expect(retryAfterMs(null)).toBe(60_000);
    expect(retryAfterMs("1")).toBe(5_000);
  });

  it("нэвтрэх хуудас ба форм таних", () => {
    expect(looksLikeLoginPage(fx("login.html"))).toBe(true);
    expect(looksLikeLoginPage(fx("invoice.html"))).toBe(false);
    expect(parseLoginForm(fx("login.html"))).toMatchObject({ action: "/index.php/home/login/check", fields: { csrf_token: "tok-123" }, hasCaptcha: false });
  });
});

describe("Сесс шифрлэлт ба нууцлал", () => {
  it("AES-GCM: буцааж тайлна, өөрчилсөн эсвэл өөр түлхүүрээр тайлахгүй", () => {
    const enc = encryptText('{"cookies":[]}', "0123456789abcdef-key");
    expect(enc).not.toContain("cookies");
    expect(decryptText(enc, "0123456789abcdef-key")).toBe('{"cookies":[]}');
    expect(decryptText(enc, "another-key-0123456789")).toBeNull();
    expect(decryptText(enc.slice(0, -4) + "AAAA", "0123456789abcdef-key")).toBeNull();
    expect(() => encryptText("x", "short")).toThrow();
  });

  it("лог дахь нууц үг, cookie-г нууна", () => {
    process.env.BTGT_PASSWORD = "very-secret-pass";
    expect(redact("login failed for very-secret-pass")).not.toContain("very-secret-pass");
    expect(redact("Cookie: PHPSESSID=abc")).toBe("Cookie: [REDACTED]");
    expect(redact("password=hunter2&x=1")).toBe("password=[REDACTED]&x=1");
  });
});

describe("Сувгийн ангилал (цэвэр логик)", () => {
  const A = (channelId: string, startDate: string, endDate: string | null = null) => ({ channelId, startDate, endDate });

  it("тухайн өдөр хүчинтэй хуваарилалт (түүхэн)", () => {
    const rows = [A("zone", "2026-01-01", "2026-06-30"), A("chain", "2026-07-01")];
    expect(effectiveAssignment(rows, "2026-03-15")?.channelId).toBe("zone");
    expect(effectiveAssignment(rows, "2026-07-01")?.channelId).toBe("chain");
    expect(effectiveAssignment(rows, "2025-12-31")).toBeNull();
  });

  it("горим: харилцагч → ХТ → Ангилаагүй", () => {
    expect(resolveChannel("AUTO", "market", "zone")).toEqual({ channelId: "market", source: "CUSTOMER" });
    expect(resolveChannel("AUTO", null, "zone")).toEqual({ channelId: "zone", source: "REPRESENTATIVE" });
    expect(resolveChannel("AUTO", null, null)).toEqual({ channelId: null, source: "NONE" });
    expect(resolveChannel("CUSTOMER", null, "zone")).toEqual({ channelId: null, source: "NONE" });
    expect(resolveChannel("REPRESENTATIVE", "market", "zone")).toEqual({ channelId: "zone", source: "REPRESENTATIVE" });
  });

  it("огнооны цонх ба хязгаар", () => {
    expect(dateWindows("2026-12-01", "2026-12-16")).toEqual([
      ["2026-12-01", "2026-12-07"],
      ["2026-12-08", "2026-12-14"],
      ["2026-12-15", "2026-12-16"],
    ]);
    expect(validateRange("2026-12-10", "2026-12-01", "2026-12-23")).toMatch(/Эхлэх/);
    expect(validateRange("2026-12-01", "2026-12-30", "2026-12-23")).toMatch(/Ирээдүйн/);
    expect(validateRange("2024-01-01", "2026-12-01", "2026-12-23")).toBeNull();
    expect(validateRange("2026-12-01", "2026-12-23", "2026-12-23")).toBeNull();
  });
});
