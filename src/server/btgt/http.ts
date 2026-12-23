// Cookie-aware HTTP client for BTGT. Node.js fetch keeps no cookies, so every
// Set-Cookie header is stored in an explicit server-side CookieJar
// (tough-cookie: domain, path, expiry, Secure) and sent back only to matching
// URLs. Redirects are followed MANUALLY and each hop is validated (approved
// HTTPS host, read-only path), so an upstream redirect can never send the
// session elsewhere. Requests are throttled, time-limited and honour
// Retry-After. Cookies, passwords and raw HTML are never logged.
import { CookieJar } from "tough-cookie";
import { btgtEnv, type BtgtEnv } from "@/server/btgt/config";
import { safeUrl, BtgtUrlError } from "@/server/btgt/urls";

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
const MAX_BODY = 8 * 1024 * 1024; // 8 MB of HTML is far more than any real page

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
  async request(href: string, opts: { method?: "GET" | "POST"; form?: Record<string, string | string[]>; purpose?: "read" | "login"; referer?: string } = {}): Promise<HttpResponse> {
    const purpose = opts.purpose ?? "read";
    let url = safeUrl(href, purpose, this.env);
    let method = opts.method ?? "GET";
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
          // A redirect may lead to the login form (session expired) or to a data page; anything else is refused.
          next = safeUrl(new URL(loc, url).toString(), purpose, this.env);
        } catch (e) {
          try {
            next = safeUrl(new URL(loc, url).toString(), "login", this.env);
          } catch {
            throw new BtgtUrlError(e instanceof Error ? `Чиглүүлэлтийг дагасангүй: ${e.message}` : "Чиглүүлэлтийг дагасангүй");
          }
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
      if (len > MAX_BODY) throw new BtgtHttpError("BTGT хариу хэт том", res.status);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > MAX_BODY) throw new BtgtHttpError("BTGT хариу хэт том", res.status);
      return { status: res.status, url: url.toString(), html: new TextDecoder("utf-8").decode(buf), redirectedTo };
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
