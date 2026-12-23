// BTGT session + read-only page access.
//
// Authentication adapter: the login URL and the form field names are NOT
// verified yet, so they come from configuration (BTGT_LOGIN_URL,
// BTGT_USERNAME_FIELD, BTGT_PASSWORD_FIELD) — nothing is guessed. The login
// page is fetched first so hidden fields (CSRF tokens etc.) are sent back.
// CAPTCHA / MFA are never bypassed: the login stops with a clear message.
// The cookie jar is persisted only encrypted (BtgtConnection.sessionData).
import { CookieJar } from "tough-cookie";
import { prisma } from "@/server/db";
import { btgtEnv, missingConfig, type BtgtEnv } from "@/server/btgt/config";
import { decryptText, encryptText } from "@/server/btgt/crypto";
import { BtgtHttp, BtgtSessionExpiredError, type FetchImpl } from "@/server/btgt/http";
import { looksLikeLoginPage, parseLoginForm } from "@/server/btgt/parse";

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
  private relogins = 0;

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
    this.http.jar = new CookieJar();
    const page = await this.http.request(this.env.loginUrl, { purpose: "login" });
    const form = parseLoginForm(page.html);
    if (!form) throw new BtgtLoginError("Нэвтрэх хуудсанд нууц үгийн талбартай форм олдсонгүй. BTGT_LOGIN_URL-ийг шалгана уу.");
    if (form.hasCaptcha) throw new BtgtLoginError("BTGT нэвтрэхэд CAPTCHA шаардаж байна. Автоматаар нэвтрэхгүй (тойрч гарахгүй).", form.inputNames);
    const names = form.inputNames.map((n) => n.replace(/ \(.*\)$/, ""));
    if (!names.includes(this.env.usernameField) || !names.includes(this.env.passwordField)) {
      throw new BtgtLoginError("Нэвтрэх формын талбарын нэр таарахгүй байна. BTGT_USERNAME_FIELD / BTGT_PASSWORD_FIELD-ийг шалгана уу.", form.inputNames);
    }
    const fields: Record<string, string> = { ...form.fields, [this.env.usernameField]: this.env.username, [this.env.passwordField]: this.env.password };
    const res = await this.http.request(form.action || page.url, { method: form.method === "get" ? "GET" : "POST", form: fields, purpose: "login", referer: page.url });
    if (looksLikeLoginPage(res.html)) throw new BtgtLoginError("BTGT нэвтрэлт амжилтгүй: нэвтрэх нэр эсвэл нууц үг буруу, эсвэл хандалт хаагдсан.");
    if (/(нэг удаагийн код|баталгаажуулах код|otp|two[- ]factor|2fa)/i.test(res.html) && /<form/i.test(res.html)) {
      throw new BtgtLoginError("BTGT нэмэлт баталгаажуулалт (MFA) шаардаж байна. Автоматаар нэвтрэхгүй.");
    }
    this.loggedIn = true;
    if (this.persist) await saveSession(this.http.jar, this.env);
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

  /** Run one request; on an expired session log in again ONCE per client and retry. */
  private async withSession(fn: () => Promise<string>): Promise<string> {
    await this.ensureSession();
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof BtgtSessionExpiredError) || this.relogins >= 1) throw e;
      this.relogins++;
      this.loggedIn = false;
      await this.login();
      return fn();
    }
  }

  private checked(html: string): string {
    if (looksLikeLoginPage(html)) throw new BtgtSessionExpiredError();
    return html;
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
