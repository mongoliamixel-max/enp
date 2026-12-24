// REST client for the PHP API (same origin: /api/...). Replaces Next.js Server
// Components' direct database access and Server Actions. No secrets here:
// everything is enforced by the PHP backend.

export type ApiErrorBody = { code: string; message: string; redirect?: string; [k: string]: unknown };

export class ApiError extends Error {
  constructor(public status: number, public body: ApiErrorBody) {
    super(body.message);
  }
}

function cookie(name: string): string | null {
  const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}

let csrfReady: Promise<void> | null = null;
/** Make sure the CSRF cookie exists (GET /api/auth/me sets it). */
export function ensureCsrf(): Promise<void> {
  if (cookie("mixel_csrf")) return Promise.resolve();
  csrfReady ??= fetch("/api/auth/me", { credentials: "same-origin" }).then(() => undefined).finally(() => (csrfReady = null));
  return csrfReady;
}

/** Called on 401 / forced password change. Set by the app shell (react-router navigate). */
let onAuthRedirect: (to: string) => void = (to) => window.location.assign(to);
export function setAuthRedirect(fn: (to: string) => void) {
  onAuthRedirect = fn;
}

// The PHP API sends instants as ISO-8601 UTC strings ("2026-01-02T03:04:05.000Z").
// Page components copied from the Next.js app expect Date objects (Prisma
// returned Dates), so page data is revived; plain-string APIs opt out.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
export function reviveDates<T>(v: T): T {
  if (typeof v === "string") return (ISO.test(v) ? new Date(v) : v) as T;
  if (Array.isArray(v)) return v.map(reviveDates) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = reviveDates(x);
    return out as T;
  }
  return v;
}

export async function api<T = unknown>(method: string, path: string, body?: unknown, opts: { raw?: boolean; signal?: AbortSignal; noAuthRedirect?: boolean; revive?: boolean } = {}): Promise<{ data: T; message?: string }> {
  const unsafe = method !== "GET" && method !== "HEAD";
  if (unsafe) await ensureCsrf();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (unsafe) headers["X-CSRF-Token"] = cookie("mixel_csrf") ?? "";
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin", signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, { code: "NETWORK", message: "Сүлжээний алдаа. Интернэт холболтоо шалгана уу." });
  }
  let json: { ok?: boolean; data?: T; message?: string; error?: ApiErrorBody } | null = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok || !json || json.ok === false) {
    const err: ApiErrorBody = json?.error ?? { code: "SERVER_ERROR", message: "Алдаа гарлаа. Дахин оролдоно уу." };
    if (!opts.noAuthRedirect) {
      if (res.status === 401) {
        const here = window.location.pathname + window.location.search;
        onAuthRedirect(here && here !== "/" && !here.startsWith("/login") ? `/login?next=${encodeURIComponent(here)}` : "/login");
      } else if (err.code === "PASSWORD_CHANGE_REQUIRED") {
        onAuthRedirect("/account/password");
      }
    }
    throw new ApiError(res.status, err);
  }
  return { data: (opts.revive ? reviveDates(json.data) : json.data) as T, message: json.message };
}

// ------------------------------------------------------------------ refresh bus
// Server Actions called revalidatePath(); here every successful mutation (and
// router.refresh()) asks mounted data hooks to reload.

const listeners = new Set<() => void>();
export function onRefresh(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function refreshAll() {
  for (const fn of [...listeners]) fn();
}
