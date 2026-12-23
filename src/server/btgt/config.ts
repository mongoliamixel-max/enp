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
    /** Login form URL (path on the BTGT host or full https URL). Not verified yet: must be configured. */
    loginUrl: (process.env.BTGT_LOGIN_URL || "").trim(),
    usernameField: (process.env.BTGT_USERNAME_FIELD || "").trim(),
    passwordField: (process.env.BTGT_PASSWORD_FIELD || "").trim(),
    /** Master switch for synchronisation (manual and automatic). */
    syncEnabled: process.env.BTGT_SYNC_ENABLED === "true",
    /** Upstream requests per batch (one cron run or one "run a batch" click). */
    batchSize: int(process.env.BTGT_SYNC_BATCH_SIZE, 10, 1, 100),
    timeoutMs: int(process.env.BTGT_REQUEST_TIMEOUT_MS, 30_000, 2_000, 120_000),
    delayMs: int(process.env.BTGT_REQUEST_DELAY_MS, 1_000, 0, 30_000),
    sessionKey: process.env.BTGT_SESSION_ENCRYPTION_KEY || "",
    /** Optional CSS selector for the order table on ShopClosedOrderList (not verified yet). */
    orderTableSelector: (process.env.BTGT_ORDER_TABLE_SELECTOR || "").trim(),
  };
}

export type BtgtEnv = ReturnType<typeof btgtEnv>;

/** What is missing before a login can be attempted (Mongolian, for the UI and CLI). */
export function missingConfig(e = btgtEnv()): string[] {
  const out: string[] = [];
  if (!e.username) out.push("BTGT_USERNAME");
  if (!e.password) out.push("BTGT_PASSWORD");
  if (!e.loginUrl) out.push("BTGT_LOGIN_URL");
  if (!e.usernameField) out.push("BTGT_USERNAME_FIELD");
  if (!e.passwordField) out.push("BTGT_PASSWORD_FIELD");
  return out;
}

/** "ab•••yz" — enough to recognise the account, never the full value. */
export function maskUsername(u: string): string {
  if (!u) return "";
  if (u.length <= 3) return `${u[0]}•••`;
  return `${u.slice(0, 2)}•••${u.slice(-1)}`;
}

/** Secrets that must never appear in logs or messages. */
export function btgtSecrets(): string[] {
  const e = btgtEnv();
  return [e.password, e.sessionKey].filter((s) => s && s.length >= 4);
}
