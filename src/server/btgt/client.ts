// BTGT session + read-only page access.
//
// CAPTCHA / MFA are never bypassed: the login stops with a clear message.
// The cookie jar is persisted only encrypted (BtgtConnection.sessionData).
import { CUSTOMER_ORDERS_PATH } from "./urls";
import { customerOrderForm, parseCustomerOrders } from "./customer-orders";
import { CookieJar } from "tough-cookie";
import { prisma } from "@/server/db";
import { btgtEnv, missingConfig, type BtgtEnv } from "@/server/btgt/config";
import { decryptText, encryptText } from "@/server/btgt/crypto";
import { BtgtHttp, BtgtSessionExpiredError, type FetchImpl } from "@/server/btgt/http";
import { loginChallenge, looksLikeLoginPage, parseLoginForm, parseShipmentList } from "@/server/btgt/parse";

export const SHIPMENT_LIST_PATH = "/index.php/home/index/ClosedOrderList";

export class BtgtConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BtgtConfigError";
  }
}

export class BtgtLoginError extends Error {
  constructor(message: string, public detectedFields: string[] = []) {
    super(message);
    this.name = "BtgtLoginError";
  }
}

/** What the sync engine needs (a fake implementation is used in tests). */
export interface BtgtSource {
  /** HTML of the closed shipment list for [from, to] (YYYY-MM-DD). */
  shipmentList(from: string, to: string): Promise<string>;
  /** HTML of a validated read-only path from an upstream page. */
  page(path: string): Promise<string>;
  /** Upstream requests made so far by this source. */
  readonly requests: number;
}

export class BtgtClient implements BtgtSource {
  http: BtgtHttp;
  private loggedIn = false;


  constructor(
    private env: BtgtEnv = btgtEnv(),
    fetchImpl?: FetchImpl,
    jar?: CookieJar,
    private persist = true,
  ) {
    this.http = new BtgtHttp(env, fetchImpl, jar);
    if (jar) this.loggedIn = true;
  }

  get requests() {
    return this.http.requests;
  }

  /** Log in with the configured account. Never logs the password or cookies. */
  async login(): Promise<void> {
    const missing = missingConfig(this.env);
    if (missing.length) throw new BtgtConfigError(`BTGT тохиргоо дутуу: ${missing.join(", ")}`);
    this.loggedIn = false;
    this.http.jar = new CookieJar();
    const env = this.env;
    const manualAjax = env.loginMode === "ajax-json";
    const page = await this.http.request((!manualAjax && env.loginUrl) || env.loginPageUrl, { purpose: "login" });
    this.rejectChallenge(page.html);
    const form = parseLoginForm(page.html);
    const ajax = manualAjax || form?.ajax;
    if (!form && !env.loginUrl) throw new BtgtLoginError("Нэвтрэх форм олдсонгүй. BTGT_LOGIN_URL тохируулна уу.");
    if (form && !ajax && form.method !== "post") throw new BtgtLoginError("Нууц үгийг зөвхөн POST хүсэлтээр илгээнэ.");
    const user = env.usernameOverride ? env.usernameField : form?.username || env.usernameField;
    const pass = env.passwordOverride ? env.passwordField : form?.password || env.passwordField;
    const unknownUser = env.usernameOverride && form?.username && !form.usernameNames.includes(user);
    const wrongPassword = env.passwordOverride && form?.password && form.password !== pass;
    if (user === pass || (!ajax && (unknownUser || wrongPassword))) {
      throw new BtgtLoginError("Нэвтрэх формын талбарын нэр таарахгүй байна.", form?.inputNames);
    }
    const action = (manualAjax && env.loginUrl) || form?.action?.trim() || page.url;
    let endpoint: URL;
    try {
      endpoint = new URL(action, page.url);
    } catch {
      throw new BtgtLoginError("Нэвтрэх хаяг буруу байна.");
    }
    const res = await this.http.request(endpoint.href, {
      method: "POST", purpose: "login", ajax: Boolean(ajax), referer: page.url, csrfHeader: form?.csrfHeader,
      form: { ...form?.fields, [user]: env.username, [pass]: env.password },
    });
    this.rejectChallenge(res.html);
    if (ajax || res.html.trim().startsWith("{")) {
      let data;
      try {
        data = JSON.parse(res.html);
      } catch {
        throw new BtgtLoginError("BTGT нэвтрэх хариу JSON биш байна.");
      }
      if (![1, true, "1"].includes(data?.success)) throw new BtgtLoginError("BTGT нэвтрэлт амжилтгүй.");
      if (typeof data.url === "string" && /^[A-Za-z0-9_/-]{1,200}$/.test(data.url)) {
        const landing = await this.http.request("/index.php/" + data.url.replace(/^\/+/, ""), { purpose: "login" });
        this.rejectChallenge(landing.html);
      }
    } else if (looksLikeLoginPage(res.html)) {
      throw new BtgtLoginError("BTGT нэвтрэлт амжилтгүй.");
    }
    const verified = await this.http.request(SHIPMENT_LIST_PATH);
    this.rejectChallenge(verified.html);
    if (looksLikeLoginPage(verified.html)) throw new BtgtLoginError("BTGT нэвтрэлт баталгаажаагүй.");
    parseShipmentList(verified.html, env);
    if (this.persist) await saveSession(this.http.jar, env);
    this.loggedIn = true;
  }

  private rejectChallenge(html: string) {
    const challenge = loginChallenge(html);
    if (challenge) throw new BtgtLoginError(`BTGT ${challenge} шаардаж байна. Автоматаар нэвтрэхгүй.`);
  }

  /** Make sure there is a session: restore the encrypted one, otherwise log in. */
  async ensureSession(): Promise<void> {
    if (this.loggedIn) return;
    if (this.persist) {
      const jar = await loadSession(this.env);
      if (jar) {
        this.http.jar = jar;
        this.loggedIn = true;
        return;
      }
    }
    await this.login();
  }

  /** Run one request; on an expired session log in again ONCE per request and retry. */
  private async withSession<T>(fn: () => Promise<T>): Promise<T> {
    await this.ensureSession();
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof BtgtSessionExpiredError)) throw e;
      this.loggedIn = false;
      await this.login();
      return fn();
    }
  }

  private checked(html: string): string {
    this.rejectChallenge(html);
    if (looksLikeLoginPage(html)) throw new BtgtSessionExpiredError();
    return html;
  }

  customerOrders(from: string, to: string) {
    return this.withSession(async () => {
      const page = this.checked((await this.http.request(CUSTOMER_ORDERS_PATH)).html);
      const search = customerOrderForm(page);
      if (from === search.searchdate && to === search.searchdate2) return parseCustomerOrders(page);
      const result = await this.http.request(CUSTOMER_ORDERS_PATH, {
        method: "POST", form: { ...search, searchdate: from, searchdate2: to },
      });
      const html = this.checked(result.html);
      const applied = customerOrderForm(html);
      if (applied.searchdate !== from || applied.searchdate2 !== to) throw new BtgtLoginError("GPS.mn сонгосон хугацааг баталгаажуулсангүй.");
      return parseCustomerOrders(html);
    });
  }

  shipmentList(from: string, to: string): Promise<string> {
    return this.withSession(async () => {
      const r = await this.http.request(SHIPMENT_LIST_PATH, { method: "POST", form: { searchdate: from, searchdate2: to, closeId: "0", search: "Хайх" } });
      return this.checked(r.html);
    });
  }

  page(path: string): Promise<string> {
    return this.withSession(async () => this.checked((await this.http.request(path)).html));
  }

  /** Feasibility study: GET a verified read page or an admin-verified study page (see safeUrl "explore"). */
  explorePage(path: string): Promise<{ html: string; url: string; status: number }> {
    return this.withSession(async () => {
      const r = await this.http.request(path, { purpose: "explore" });
      return { html: this.checked(r.html), url: r.url, status: r.status };
    });
  }
}

// ------------------------------------------------------------------ encrypted session storage

export async function saveSession(jar: CookieJar, env = btgtEnv()) {
  const now = new Date();
  const data: Record<string, unknown> = { status: "CONNECTED", lastLoginAt: now, lastError: null };
  if (env.sessionKey.length >= 16) {
    const serialized = await jar.serialize();
    const expiries = (serialized.cookies ?? [])
      .map((c) => (c.expires && c.expires !== "Infinity" ? new Date(String(c.expires)).getTime() : NaN))
      .filter((t) => Number.isFinite(t));
    data.sessionData = encryptText(JSON.stringify(serialized), env.sessionKey);
    data.sessionExpiresAt = expiries.length ? new Date(Math.min(...expiries)) : null;
  } else {
    data.sessionData = null;
    data.sessionExpiresAt = null;
  }
  await prisma.btgtConnection.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
}

export async function loadSession(env = btgtEnv()): Promise<CookieJar | null> {
  if (env.sessionKey.length < 16) return null;
  const c = await prisma.btgtConnection.findUnique({ where: { id: "default" } });
  if (!c?.sessionData || c.status === "DISCONNECTED") return null;
  if (c.sessionExpiresAt && c.sessionExpiresAt <= new Date()) return null;
  const plain = decryptText(c.sessionData, env.sessionKey);
  if (!plain) return null;
  try {
    return await CookieJar.deserialize(JSON.parse(plain));
  } catch {
    return null;
  }
}

export async function clearSession(status: "DISCONNECTED" | "ERROR" = "DISCONNECTED", error: string | null = null) {
  const data = { status, sessionData: null, sessionExpiresAt: null, lastError: error };
  await prisma.btgtConnection.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
}
