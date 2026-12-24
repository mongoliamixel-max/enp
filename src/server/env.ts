// Central, validated access to environment configuration. Values are read on
// every call (so tests can change process.env) and secrets are never logged.
// Nothing here is ever sent to the browser (no NEXT_PUBLIC_ variables).

import { readTimelyKey } from "./timely/key";

const bool = (v: string | undefined, dflt = false) => (v === undefined || v === "" ? dflt : v === "true");

export function appConfig() {
  return {
    appName: process.env.APP_NAME || "Mixel To-Do",
    appEnv: process.env.APP_ENV || (process.env.NODE_ENV === "production" ? "production" : "development"),
    appUrl: (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, ""),
    appSecret: process.env.APP_SECRET || "",
  };
}

export function isProduction() {
  return appConfig().appEnv === "production" || process.env.NODE_ENV === "production";
}

export function timelyEnv() {
  const { apiKey, keySource } = readTimelyKey();
  return {
    keySource,
    baseUrl: keySource === "file" ? "https://api.timely.mn/openapi" : (process.env.TIMELY_API_BASE_URL || "https://api.timely.mn/openapi").replace(/\/+$/, ""),
    apiKey,
    /** Upper bound for real notifications; an administrator must still activate them. */
    notificationsEnabled: bool(process.env.TIMELY_NOTIFICATIONS_ENABLED),
    employeeSyncEnabled: bool(process.env.TIMELY_EMPLOYEE_SYNC_ENABLED),
    /** Upper bound for attendance/request automation; each rule must also be enabled by an administrator. */
    automationEnabled: bool(process.env.TIMELY_AUTOMATION_ENABLED),
    /** Built-in mock Timely service. Defaults to on when no API key is configured. */
    mock: bool(process.env.TIMELY_MOCK, keySource === "env" && !apiKey),
  };
}

/** "live" talks to api.timely.mn; "mock" uses the labelled in-process mock service. */
export function timelyMode(): "live" | "mock" {
  const t = timelyEnv();
  return !t.mock && (t.apiKey || t.keySource !== "env") ? "live" : "mock";
}

/** Remove known secrets from any text before it is logged or shown. */
export function redact(text: string): string {
  let out = text;
  for (const secret of [readTimelyKey().apiKey, process.env.TIMELY_API_KEY, process.env.APP_SECRET, process.env.CRON_SECRET, process.env.BTGT_USERNAME, process.env.BTGT_PASSWORD, process.env.BTGT_SESSION_ENCRYPTION_KEY, process.env.VAPID_PRIVATE_KEY]) {
    if (secret && secret.length >= 6) out = out.split(secret).join("[REDACTED]");
  }
  return out
    .replace(/timely_sk_[A-Za-z0-9_-]+/g, "timely_sk_[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/g, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, "[JWT_REDACTED]")
    .replace(/((?:set-)?cookie["']?\s*[:=]\s*)[^\n]+/gi, "$1[REDACTED]")
    .replace(/((?:password|passwd|pwd)["']?\s*[:=]\s*)[^\s&"',}]+/gi, "$1[REDACTED]");
}

export type EnvIssue = { level: "error" | "warn"; message: string };

const LEGACY_VARS = [
  "VIBER_MODE", "VIBER_API_ENABLED", "VIBER_AUTH_TOKEN", "VIBER_BOT_URI", "VIBER_WEBHOOK_URL", "VIBER_BOT_NAME",
  "VIBER_BOT_AVATAR", "VIBER_API_BASE_URL", "VIBER_TEST_MODE", "VIBER_TEST_RECIPIENT_LIMIT", "TIMELY_MODE",
  "TIMELY_API_ENABLED", "TIMELY_API_TOKEN", "TIMELY_APP_URL", "ATTENDANCE_AUTOMATION_ENABLED", "AI_ENABLED", "TELEGRAM_BOT_TOKEN", "WHATSAPP_TOKEN",
];

/** Startup validation. Errors are fatal in production; warnings are printed. */
export function validateEnv(): EnvIssue[] {
  const issues: EnvIssue[] = [];
  const prod = isProduction();
  const err = (m: string) => issues.push({ level: prod ? "error" : "warn", message: m });
  const dbUrl = process.env.DATABASE_URL || "";
  if (!dbUrl) issues.push({ level: "error", message: "DATABASE_URL тохируулаагүй" });
  else if (!/^mysql:\/\//.test(dbUrl)) issues.push({ level: "error", message: "DATABASE_URL нь mysql:// хаяг байх ёстой (MySQL / MariaDB)" });
  if (appConfig().appSecret.length < 32) issues.push({ level: "error", message: "APP_SECRET 32-оос дээш тэмдэгт байх ёстой (идэвхжүүлэх кодын hash-д ашиглана)" });
  // http:// is accepted only for a loopback address (local test of the production build).
  if (prod && !/^https:\/\//.test(appConfig().appUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(appConfig().appUrl)) err("Production орчинд APP_URL нь https:// хаяг байх ёстой");
  const t = timelyEnv();
  if (t.keySource !== "env" && !t.apiKey) issues.push({ level: "warn", message: "timely.local.json файлын apiKey утгыг шалгана уу." });
  if (t.apiKey && !t.apiKey.startsWith("timely_sk_")) issues.push({ level: "warn", message: "TIMELY_API_KEY нь timely_sk_ угтвартай байх ёстой" });
  if (t.automationEnabled && !t.notificationsEnabled) issues.push({ level: "warn", message: "TIMELY_AUTOMATION_ENABLED=true боловч TIMELY_NOTIFICATIONS_ENABLED=false: сануулга зөвхөн бүртгэгдэнэ" });
  if (prod && process.env.SEED_DEMO_PASSWORD) issues.push({ level: "warn", message: "Production орчинд SEED_DEMO_PASSWORD хэрэггүй — устгана уу" });
  if (t.notificationsEnabled && !t.apiKey) issues.push({ level: "warn", message: "TIMELY_NOTIFICATIONS_ENABLED=true боловч TIMELY_API_KEY хоосон" });
  const btgtKey = process.env.BTGT_SESSION_ENCRYPTION_KEY || "";
  // Web Push is optional: misconfiguration never blocks startup, Timely keeps working.
  const pushOn = process.env.WEB_PUSH_ENABLED === "true";
  const vapidPub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
  const vapidPriv = process.env.VAPID_PRIVATE_KEY ?? "";
  const vapidSubject = process.env.VAPID_SUBJECT ?? "";
  if (pushOn && (!vapidPub || !vapidPriv)) issues.push({ level: "warn", message: "WEB_PUSH_ENABLED=true боловч NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY хоосон: Web Push ажиллахгүй (Timely хэвээр)" });
  if (pushOn && !/^(mailto:|https:\/\/)/.test(vapidSubject)) issues.push({ level: "warn", message: "VAPID_SUBJECT нь mailto:... эсвэл https://... хэлбэртэй байх ёстой" });
  if (vapidPriv && vapidPub && vapidPriv === vapidPub) issues.push({ level: "warn", message: "VAPID_PRIVATE_KEY нь нийтийн түлхүүртэй ижил байна — түлхүүрээ шалгана уу" });
  if (pushOn && prod && !(process.env.APP_URL ?? "").startsWith("https://")) issues.push({ level: "warn", message: "Web Push болон PWA суулгалт HTTPS шаардана: APP_URL-ээ шалгана уу" });
  if (btgtKey && btgtKey.length < 16) issues.push({ level: "warn", message: "BTGT_SESSION_ENCRYPTION_KEY 16-аас дээш тэмдэгт байх ёстой (богино бол BTGT сесс хадгалагдахгүй)" });
  // Form URL and input names are discovered during login.
  if (process.env.BTGT_BASE_URL) {
    try {
      const url = new URL(process.env.BTGT_BASE_URL);
      if (url.origin !== "https://app.gps.mn" || url.username || url.password) err("BTGT_BASE_URL нь https://app.gps.mn серверийн хаяг байх ёстой");
    } catch {
      err("BTGT_BASE_URL буруу байна");
    }
  }
  const legacy = LEGACY_VARS.filter((k) => process.env[k] !== undefined && process.env[k] !== "");
  if (legacy.length) issues.push({ level: "warn", message: `Ашиглагдахаа больсон хувьсагчид (устгаж болно): ${legacy.join(", ")}` });
  return issues;
}

/** Seeded demo accounts are hidden from selectors unless SHOW_TEST_ACCOUNTS=true outside production. */
export function showTestAccounts(): boolean {
  return !isProduction() && process.env.SHOW_TEST_ACCOUNTS === "true";
}

/** Secret used to hash activation codes. There is no fallback value: APP_SECRET (32+ characters) is required. */
export function hashingSecret(): string {
  const s = appConfig().appSecret;
  if (s.length >= 32) return s;
  throw new Error("APP_SECRET is missing or shorter than 32 characters");
}
