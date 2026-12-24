// BTGT GPS configuration. Credentials live ONLY in server environment
// variables (one organisation account); nothing here reaches the browser.
// Values are read on every call so tests and cPanel changes apply immediately.

const int = (v: string | undefined, dflt: number, min: number, max: number) => {
  const n = parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

/** Hosts that may ever be contacted. app.gps.mn is the verified BTGT host. */
export const DEFAULT_ALLOWED_HOSTS = ["app.gps.mn"];

export function btgtEnv() {
  const baseUrl = (process.env.BTGT_BASE_URL || "https://app.gps.mn").trim().replace(/\/+$/, "");
  const extra = (process.env.BTGT_ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return {
    baseUrl,
    allowedHosts: [...new Set([...DEFAULT_ALLOWED_HOSTS, ...extra])],
    username: (process.env.BTGT_USERNAME || "").trim(),
    password: process.env.BTGT_PASSWORD || "",
    loginUrl: (process.env.BTGT_LOGIN_URL || "").trim(),
    /**
     * "form": fetch the login page and post its <form> (hidden/CSRF fields included).
     * "ajax-json": post the fields to BTGT_LOGIN_URL and read a JSON answer
     * ({success: 1, url} / {error}) — the mechanism app.gps.mn's own login page uses.
     */
    loginMode: (process.env.BTGT_LOGIN_MODE || "form").trim() === "ajax-json" ? ("ajax-json" as const) : ("form" as const),
    /** Page opened first in ajax-json mode (initial session cookie), default "/". */
    loginPageUrl: (process.env.BTGT_LOGIN_PAGE_URL || baseUrl).trim(),
    usernameField: process.env.BTGT_USERNAME_FIELD?.trim() || "username",
    usernameOverride: Boolean(process.env.BTGT_USERNAME_FIELD?.trim()),
    passwordField: process.env.BTGT_PASSWORD_FIELD?.trim() || "password",
    passwordOverride: Boolean(process.env.BTGT_PASSWORD_FIELD?.trim()),
    /** Upstream requests per batch (one cron run or one "run a batch" click). */
    batchSize: int(process.env.BTGT_SYNC_BATCH_SIZE, 10, 1, 100),
    timeoutMs: int(process.env.BTGT_REQUEST_TIMEOUT_MS, 30_000, 2_000, 120_000),
    delayMs: int(process.env.BTGT_REQUEST_DELAY_MS, 1_000, 0, 30_000),
    sessionKey: process.env.BTGT_SESSION_ENCRYPTION_KEY || "",
    /** Optional CSS selector for the order table on ShopClosedOrderList (not verified yet). */
    orderTableSelector: (process.env.BTGT_ORDER_TABLE_SELECTOR || "").trim(),
    /**
     * Feasibility study: EXACT extra paths (no query string) an administrator
     * has personally verified as view-only pages. Fetched with GET only, only
     * on a manual click. Empty by default (default-deny).
     */
    explorerPages: explorerPages(process.env.BTGT_EXPLORER_PAGES),
    /** Production writes are disabled in code. The env value is only reported, never honoured. */
    writeEnabled: false as const,
    writeRequested: (process.env.BTGT_WRITE_ENABLED || "").trim().toLowerCase() === "true",
  };
}

/** "/a/b, /c" -> ["/a/b", "/c"] (decoded, lower-case); anything with a query, "..", or not starting with "/" is dropped. */
export function explorerPages(raw: string | undefined): string[] {
  const out = new Set<string>();
  for (const part of (raw || "").split(",")) {
    const p = part.trim();
    if (!p.startsWith("/") || p.includes("?") || p.includes("#") || p.length > 200) continue;
    let d: string;
    try {
      d = decodeURIComponent(p).toLowerCase();
    } catch {
      continue;
    }
    if (d.includes("..") || /\s/.test(d)) continue;
    out.add(d);
    if (out.size >= 10) break;
  }
  return [...out];
}

export type BtgtEnv = ReturnType<typeof btgtEnv>;

/** What is missing before a login can be attempted (Mongolian, for the UI and CLI). */
export function missingConfig(e = btgtEnv()): string[] {
  const out: string[] = [];
  if (!e.username) out.push("BTGT_USERNAME");
  if (!e.password) out.push("BTGT_PASSWORD");
  if (e.sessionKey.length < 16) out.push("BTGT_SESSION_ENCRYPTION_KEY");
  return out;
}

/** Secrets that must never appear in logs or messages. */
export function btgtSecrets(): string[] {
  const e = btgtEnv();
  return [e.username, e.password, e.sessionKey].filter((s) => s && s.length >= 4);
}
