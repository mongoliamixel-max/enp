// Chooses the real Timely API or the labelled mock, and records connection
// state (no secrets) for the admin status screen.
import { timelyEnv, timelyMode } from "@/server/env";
import { getSettings, setSetting } from "@/server/settings";
import { fetchCompany, fetchEmployees, getAccessToken, sendNotification, clearTimelyTokenCache, TimelyError, type SendInput, type SendResult } from "@/server/timely/client";
import { mockTimely } from "@/server/timely/mock";

export { timelyMode };

export function isMock() {
  return timelyMode() === "mock";
}

export async function timelyCompany() {
  return isMock() ? mockTimely.company() : fetchCompany();
}

export async function timelyEmployees() {
  return isMock() ? mockTimely.employees() : fetchEmployees();
}

export async function timelySend(input: SendInput): Promise<SendResult> {
  return isMock() ? mockTimely.send(input) : sendNotification(input);
}

/** Is a real notification allowed right now? (env switch + key + live mode + admin activation) */
export async function notificationsLive(): Promise<boolean> {
  const t = timelyEnv();
  if (isMock() || !t.notificationsEnabled || !t.apiKey) return false;
  return (await getSettings())["timely.notificationsActivated"] === "true";
}

export type ConnectionTest = {
  ok: boolean;
  mode: "live" | "mock";
  companyName: string | null;
  scopes: string[];
  missingScopes: string[];
  message: string;
};

export const REQUIRED_SCOPES = ["company:read", "employee:read", "notification:send"] as const;

/** Token exchange + GET /company. Never returns the key or the token. */
export async function testConnection(): Promise<ConnectionTest> {
  if (isMock()) {
    const c = await mockTimely.company();
    return { ok: true, mode: "mock", companyName: c.name, scopes: [...REQUIRED_SCOPES], missingScopes: [], message: "Туршилтын (mock) горим: жинхэнэ Timely-д холбогдоогүй." };
  }
  try {
    clearTimelyTokenCache();
    const { scopes } = await getAccessToken(true);
    await setSetting("timely.scopes", scopes.join(","));
    const missing = REQUIRED_SCOPES.filter((s) => !scopes.includes(s));
    const company = scopes.includes("company:read") ? await fetchCompany() : null;
    await setSetting("timely.lastApiSuccessAt", new Date().toISOString());
    if (company?.name) await setSetting("timely.companyName", company.name);
    // A successful test clears an auth pause on the notification queue.
    const s = await getSettings();
    if (s["timely.notifyPauseReason"] === "AUTH") {
      await setSetting("timely.notifyPausedUntil", "");
      await setSetting("timely.notifyPauseReason", "");
    }
    return {
      ok: missing.length === 0,
      mode: "live",
      companyName: company?.name ?? null,
      scopes,
      missingScopes: missing,
      message: missing.length ? `Холбогдлоо, гэхдээ дутуу эрх: ${missing.join(", ")}` : "Timely-тэй амжилттай холбогдлоо.",
    };
  } catch (e) {
    const message = e instanceof TimelyError ? e.message : "Timely-тэй холбогдоход алдаа гарлаа.";
    await setSetting("timely.lastApiErrorAt", new Date().toISOString());
    await setSetting("timely.lastApiError", message.slice(0, 300));
    return { ok: false, mode: "live", companyName: null, scopes: [], missingScopes: [...REQUIRED_SCOPES], message };
  }
}
