// Chooses the real Timely API or the labelled mock, and records connection
// state (no secrets, no personal data) for the administrator screens.
import { timelyEnv, timelyMode } from "@/server/env";
import { prisma } from "@/server/db";
import { getSettings, setSetting } from "@/server/settings";
import {
  keyFingerprint,
  clearTimelyTokenCache,
  fetchCompany,
  fetchEmployeeAttendance,
  fetchEmployees,
  fetchRequestTypes,
  getAccessToken,
  sendNotification,
  TimelyError,
  type SendInput,
  type SendResult,
} from "@/server/timely/client";
import { mockTimely, mockTimelyExtra } from "@/server/timely/mock";
import { ubDayKey } from "@/lib/format";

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

export async function timelyAttendance(workerId: number, dateFrom: string, dateTo = dateFrom) {
  return isMock() ? mockTimelyExtra.attendance(workerId, dateFrom, dateTo) : fetchEmployeeAttendance(workerId, dateFrom, dateTo);
}

export async function timelyRequestTypes() {
  return isMock() ? mockTimelyExtra.requestTypes() : fetchRequestTypes();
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

/** Scopes the app needs. company:read only shows the company name, so it is optional. */
export const REQUIRED_SCOPES = ["employee:read", "attendance:read", "notification:send"] as const;
export const OPTIONAL_SCOPES = ["company:read"] as const;
export const ALL_SCOPES = [...REQUIRED_SCOPES, ...OPTIONAL_SCOPES] as const;
export type Scope = (typeof ALL_SCOPES)[number];

export const SCOPE_PURPOSE: Record<Scope, string> = {
  "company:read": "Байгууллагын нэрийг харуулах (заавал биш)",
  "employee:read": "Ажилтны мэдээлэл шинэчлэх (синк)",
  "attendance:read": "Ирц шалгаж цаг бүртгэлийн сануулга илгээх",
  "notification:send": "Timely апп руу мэдэгдэл илгээх",
};

export function scopesCurrent(s: Awaited<ReturnType<typeof getSettings>>) {
  const { apiKey } = timelyEnv();
  return Boolean(apiKey && s["timely.scopesCheckedAt"] && s["timely.checkedKeyHash"] === keyFingerprint(apiKey));
}

/** Scopes granted to the key, as last reported by POST /auth/token (mock: all). */
export async function grantedScopes(): Promise<string[]> {
  if (isMock()) return [...ALL_SCOPES];
  const settings = await getSettings();
  if (!scopesCurrent(settings)) return [];
  const s = settings["timely.scopes"];
  return s ? s.split(",").filter(Boolean) : [];
}

export async function hasScope(scope: Scope): Promise<boolean> {
  return (await grantedScopes()).includes(scope);
}

export type ConnectionTest = {
  ok: boolean;
  mode: "live" | "mock";
  companyName: string | null;
  scopes: string[];
  missingScopes: string[];
  message: string;
};

/** Token exchange (+ GET /company when allowed). Never returns the key or the token. */
export async function testConnection(): Promise<ConnectionTest> {
  if (isMock()) {
    const c = await mockTimely.company();
    return { ok: true, mode: "mock", companyName: c.name, scopes: [...ALL_SCOPES], missingScopes: [], message: "Туршилтын (mock) горим: жинхэнэ Timely-д холбогдоогүй." };
  }
  try {
    clearTimelyTokenCache();
    const fingerprint = keyFingerprint(timelyEnv().apiKey);
    const { scopes } = await getAccessToken(true);
    const now = new Date().toISOString();
    await setSetting("timely.scopes", scopes.join(","));
    await setSetting("timely.scopesCheckedAt", now);
    await setSetting("timely.checkedKeyHash", fingerprint);
    const missing = REQUIRED_SCOPES.filter((s) => !scopes.includes(s));
    const company = scopes.includes("company:read") ? await fetchCompany() : null;
    await setSetting("timely.lastApiSuccessAt", now);
    await setSetting("timely.companyName", company?.name ?? "");
    // A successful test clears an auth pause on the notification queue.
    const s = await getSettings();
    if (s["timely.notifyPauseReason"] === "AUTH") {
      await setSetting("timely.notifyPausedUntil", "");
      await setSetting("timely.notifyPauseReason", "");
    }
    return {
      ok: true,
      mode: "live",
      companyName: company?.name ?? null,
      scopes,
      missingScopes: missing,
      message: missing.length ? `Холбогдлоо. Дутуу эрх: ${missing.join(", ")}` : "Timely-тэй амжилттай холбогдлоо. Бүх эрх байна.",
    };
  } catch (e) {
    const message = e instanceof TimelyError ? e.message : "Timely-тэй холбогдоход алдаа гарлаа.";
    await setSetting("timely.lastApiErrorAt", new Date().toISOString());
    await setSetting("timely.lastApiError", message.slice(0, 300));
    return { ok: false, mode: "live", companyName: null, scopes: [], missingScopes: [...REQUIRED_SCOPES], message };
  }
}

export type AttendanceCheck = {
  ok: boolean;
  at: string;
  date: string;
  message: string;
  /** Documented fields actually present in the response (structure only, no values). */
  fields?: { clockIn: boolean; clockOut: boolean; requests: boolean };
};

/**
 * "Ирцийн мэдээлэл шалгах": reads today's attendance of ONE linked active
 * employee and records only whether the documented fields are present.
 * Attendance automation refuses to run until this check has succeeded.
 */
export async function checkAttendanceAccess(now = new Date()): Promise<AttendanceCheck> {
  const date = ubDayKey(now);
  const base = { at: now.toISOString(), date };
  const save = async (r: AttendanceCheck) => {
    await setSetting("timely.attendanceCheck", JSON.stringify(r));
    return r;
  };
  if (!isMock() && !(await hasScope("attendance:read"))) {
    return save({ ...base, ok: false, message: "Түлхүүрт attendance:read эрх алга (эхлээд «Холболт шалгах»)." });
  }
  const sample = await prisma.employee.findFirst({
    where: { isActive: true, employmentStatus: "ACTIVE", timelyEmployeeId: { not: null } },
    select: { timelyEmployeeId: true },
    orderBy: { timelySyncedAt: "desc" },
  });
  if (!sample?.timelyEmployeeId) return save({ ...base, ok: false, message: "Timely-тэй холбогдсон идэвхтэй ажилтан алга. Эхлээд ажилтны мэдээллийг шинэчилнэ үү." });
  try {
    const r = await timelyAttendance(Number(sample.timelyEmployeeId), date);
    const day = r.days.find((d) => d.date === date);
    await setSetting("timely.lastApiSuccessAt", now.toISOString());
    await setSetting("timely.lastAttendanceAt", now.toISOString());
    if (!day) return save({ ...base, ok: false, message: "Ирцийн хариу ирсэн боловч өнөөдрийн мөр алга. Автомат сануулга энэ ажилтныг алгасна." });
    return save({
      ...base,
      ok: day.requests !== "unknown",
      fields: { clockIn: true, clockOut: true, requests: day.requests !== "unknown" },
      message: day.requests === "unknown" ? "Ирцийн хариунд requests талбар алга — чөлөө/хүсэлтийг шалгах боломжгүй тул сануулга идэвхжүүлэхгүй." : "Ирцийн мэдээлэл баримт бичигт заасан бүтэцтэй ирлээ.",
    });
  } catch (e) {
    const message = e instanceof TimelyError ? e.message : "Ирцийн мэдээлэл авахад алдаа гарлаа.";
    await setSetting("timely.lastApiErrorAt", now.toISOString());
    await setSetting("timely.lastApiError", `Ирц: ${message}`.slice(0, 300));
    return save({ ...base, ok: false, message });
  }
}

/**
 * New Timely request notifications need data the public OpenAPI (v1.0.0) does
 * not provide. Kept here so the administrator sees exactly what is missing.
 */
export const REQUEST_AUTOMATION_GAPS = [
  "Timely-ийн API нь хүлээгдэж буй хүсэлт болон батлах хүнийг заадаггүй.",
  "Энэ аппын Хүсэлт хэсэгт үүсгэсэн хүсэлтийн мэдэгдэл болон гараар илгээх мэдэгдэл тусдаа ажиллана.",
] as const;

export function requestAutomationSupported(): boolean {
  return false;
}
