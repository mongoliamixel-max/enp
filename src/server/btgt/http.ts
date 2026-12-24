// Cookie-aware HTTP client for BTGT. Node.js fetch keeps no cookies, so every
// Set-Cookie header is stored in an explicit server-side CookieJar
// (tough-cookie: domain, path, expiry, Secure) and sent back only to matching
// URLs. Redirects are followed MANUALLY and each hop is validated (approved
// HTTPS host, read-only path), so an upstream redirect can never send the
// session elsewhere. Requests are throttled, time-limited and honour
// Retry-After. Cookies, passwords and raw HTML are never logged.
import { CookieJar } from "tough-cookie";
import { btgtEnv, type BtgtEnv } from "@/server/btgt/config";
import { CUSTOMER_ORDERS_PATH, safeUrl, BtgtUrlError } from "@/server/btgt/urls";

export class BtgtHttpError extends Error {
  constructor(
    message: string,
    public status: number | null = null,
    public retryable = false,
  ) {
    super(message);
    this.name = "BtgtHttpError";
  }
}

export class BtgtRateLimitError extends BtgtHttpError {
  constructor(public retryAfterMs: number, status: number) {
    super("BTGT хүсэлтийн хязгаар: түр хүлээнэ", status, true);
    this.name = "BtgtRateLimitError";
  }
}

export class BtgtSessionExpiredError extends Error {
  constructor(message = "BTGT сесс дууссан эсвэл нэвтрээгүй") {
    super(message);
    this.name = "BtgtSessionExpiredError";
  }
}

export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

export type HttpResponse = { status: number; url: string; html: string; redirectedTo: string[] };

const MAX_REDIRECTS = 5;
export class BtgtBodyTooLarge extends BtgtHttpError {
  constructor() { super("BTGT хариу хэт том", 413); }
}

const MAX_BODY = 8 * 1024 * 1024; // Per response, before building the HTML tree.

/** Retry-After seconds or HTTP date -> milliseconds (bounded 5 s .. 30 min). */
export function retryAfterMs(header: string | null, now = Date.now()): number {
  const dflt = 60_000;
  if (!header) return dflt;
  const secs = Number(header);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(header) - now;
  if (!Number.isFinite(ms)) return dflt;
  return Math.min(30 * 60_000, Math.max(5_000, ms));
}

export class BtgtHttp {
  jar: CookieJar;
  private lastRequestAt = 0;
  requests = 0;
  /** HTTP status of the last successful response (for the feasibility preview). */
  lastStatus: number | null = null;

  constructor(
    private env: BtgtEnv = btgtEnv(),
    private fetchImpl: FetchImpl = (u, i) => fetch(u, i),
    jar?: CookieJar,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.jar = jar ?? new CookieJar();
  }

  private async throttle() {
    const wait = this.lastRequestAt + this.env.delayMs - Date.now();
    if (this.lastRequestAt && wait > 0) await this.sleep(wait);
    this.lastRequestAt = Date.now();
  }

  /**
   * GET or POST (application/x-www-form-urlencoded) with cookies and validated
   * redirects. `purpose` selects which paths are allowed (see safeUrl).
   */
  async request(href: string, opts: { method?: "GET" | "POST"; form?: Record<string, string | string[]>; purpose?: "read" | "login" | "explore"; referer?: string; ajax?: boolean; csrfHeader?: string } = {}): Promise<HttpResponse> {
    const purpose = opts.purpose ?? "read";
    let url = safeUrl(href, purpose, this.env);
    let method = opts.method ?? "GET";
    // The feasibility study never sends a body: GET only, no form data.
    if (purpose === "explore" && (method !== "GET" || opts.form)) throw new BtgtUrlError("Судалгаа зөвхөн GET хүсэлт илгээнэ");
    // Only the two known report search forms may POST data.
    if (purpose === "read" && method === "POST") {
      const f = opts.form ?? {};
      const exact = (...names: string[]) => names.length === Object.keys(f).length && names.every(k => Object.hasOwn(f, k));
      const date = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
      const shipments = url.pathname === "/index.php/home/index/ClosedOrderList" &&
        exact("searchdate", "searchdate2", "closeId", "search") && f.closeId === "0";
      const orders = url.pathname === CUSTOMER_ORDERS_PATH &&
        exact("searchdate", "searchdate2", "manager[]", "searchRD", "searchNo", "huviarlalt", "devList", "search") &&
        f.searchRD === "" && f.searchNo === "" && f.huviarlalt === "0" &&
        typeof f.devList === "string" && /^[\d,]*$/.test(f.devList) &&
        Array.isArray(f["manager[]"]) && f["manager[]"].every(id => /^\d+$/.test(id));
      if (url.search || !date(f.searchdate) || !date(f.searchdate2) || f.search !== "Хайх" || !(shipments || orders)) {
        throw new BtgtUrlError("Зөвхөн тайлангийн хайлт зөвшөөрнө");
      }
    }
    let body: string | undefined;
    if (opts.form) {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.form)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
      body = p.toString();
    }
    const redirectedTo: string[] = [];
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await this.throttle();
      const headers: Record<string, string> = {
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "mn,en;q=0.8",
        "User-Agent": "MixelTodo-SalesSync/1.0 (read-only)",
      };
      const cookie = await this.jar.getCookieString(url.toString());
      if (cookie) headers.Cookie = cookie;
      if (opts.ajax && purpose === "login" && method === "POST") {
        headers["X-Requested-With"] = "XMLHttpRequest";
        headers.Origin = url.origin;
        headers.Accept = "application/json, text/javascript, */*; q=0.01";
      }
      if (opts.csrfHeader && method === "POST" && purpose === "login") headers["X-CSRF-Token"] = opts.csrfHeader;
      if (opts.referer) headers.Referer = opts.referer;
      if (body !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
      let res: Response;
      try {
        this.requests++;
        res = await this.fetchImpl(url.toString(), { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(this.env.timeoutMs) });
      } catch (e) {
        const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
        throw new BtgtHttpError(timeout ? "BTGT сервер хугацаандаа хариу өгсөнгүй" : "BTGT сервертэй холбогдож чадсангүй", null, true);
      }
      for (const sc of setCookies(res.headers)) {
        // Invalid or foreign-domain cookies are ignored by the jar rules.
        await this.jar.setCookie(sc, url.toString(), { ignoreError: true });
      }
      if (res.status === 429 || res.status === 503) throw new BtgtRateLimitError(retryAfterMs(res.headers.get("retry-after")), res.status);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new BtgtHttpError("Буруу чиглүүлэлт", res.status);
        let next: URL;
        try {
          const target = new URL(loc, url);
          // Treat a redirect to the login screen as expiry without forwarding the search.
          if (purpose !== "login" && target.origin === "https://app.gps.mn" &&
              (target.pathname === "/" || /\/(login|signin)\/?$/i.test(target.pathname) ||
               (this.env.loginUrl && target.pathname === safeUrl(this.env.loginUrl, "login", this.env).pathname))) {
            throw new BtgtSessionExpiredError();
          }
          next = safeUrl(target.href, purpose, this.env);
          if (method === "POST" && ![301, 302, 303].includes(res.status)) {
            throw new BtgtUrlError("POST хүсэлтийг давтан илгээхгүй");
          }
        } catch (error) {
          if (error instanceof BtgtSessionExpiredError) throw error;
          throw new BtgtUrlError("Чиглүүлэлтийг дагасангүй");
        }
        redirectedTo.push(next.pathname);
        // 303 (and 301/302 after POST, as browsers do) continue with GET.
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
          method = "GET";
          body = undefined;
        }
        url = next;
        continue;
      }
      if (res.status === 401 || res.status === 403) throw new BtgtSessionExpiredError("BTGT хандалт татгалзсан (401/403)");
      if (res.status >= 500) throw new BtgtHttpError(`BTGT серверийн алдаа (${res.status})`, res.status, true);
      if (res.status >= 400) throw new BtgtHttpError(`BTGT хүсэлт амжилтгүй (${res.status})`, res.status, false);
      const len = Number(res.headers.get("content-length") || 0);
      if (len > MAX_BODY) {
        await res.body?.cancel();
        throw new BtgtBodyTooLarge();
      }
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let html = "";
      let bytes = 0;
      while (reader) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BODY) {
          await reader.cancel();
          throw new BtgtBodyTooLarge();
        }
        html += decoder.decode(value, { stream: true });
      }
      this.lastStatus = res.status;
      return { status: res.status, url: url.toString(), html: html + decoder.decode(), redirectedTo };
    }
    throw new BtgtHttpError("Хэт олон чиглүүлэлт", null);
  }
}

/** All Set-Cookie headers (Node's Headers.getSetCookie, with a fallback). */
export function setCookies(h: Headers): string[] {
  const anyH = h as Headers & { getSetCookie?: () => string[] };
  if (typeof anyH.getSetCookie === "function") return anyH.getSetCookie();
  const v = h.get("set-cookie");
  return v ? v.split(/,(?=\s*[A-Za-z0-9_.-]+=)/) : [];
}
