// Timely OpenAPI client, built only from the official spec
// (https://developer.timely.mn/openapi.en.json, v1.0.0).
//
//   Base URL            https://api.timely.mn/openapi
//   POST /auth/token    {apiKey} -> 1-hour JWT (10 calls/min per key+IP)
//   GET  /company       scope company:read   (Bearer access token)
//   GET  /employees     scope employee:read  (Bearer access token)
//   GET  /employees/attendance  scope attendance:read — one employee, per day:
//                       documented fields date, clockIn, clockOut, requests
//   GET  /request-types scope attendance:read — request type codes/groups
//   POST /notifications scope notification:send; "Authorization: Bearer
//                       timely_sk_..." (API key directly) or an access token;
//                       Idempotency-Key header (<=255 chars, kept 24h);
//                       20 requests/min per key; daily company quota.
//
// Every response is checked for BOTH the HTTP status and the envelope's
// `success` field, and validated with zod. Only allowlisted employee fields
// leave this module (no register, tinNumber, annual leave ...).
import crypto from "crypto";
import { z } from "zod";
import { timelyEnv } from "@/server/env";
import { logIntegration } from "@/server/integration-log";

export class TimelyError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number | null,
    public readonly kind: "auth" | "scope" | "rate" | "validation" | "server" | "network" | "config" | "invalid_response" | "not_found",
    public readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------ schemas

const Envelope = z.object({ success: z.boolean(), message: z.string().optional(), result: z.unknown().optional() });

const TokenResult = z.object({
  accessToken: z.string().min(10),
  tokenType: z.literal("Bearer"),
  expiresIn: z.number().int().positive(),
  scopes: z.array(z.string()),
});

const CompanySchema = z.object({ id: z.number().int(), name: z.string().nullable().optional() });

/** Allowlist: everything else in an employee record is discarded here. */
const EmployeeSchema = z.object({
  workerId: z.number().int().positive(),
  firstname: z.string().nullable().optional(),
  lastname: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  position: z.string().nullable().optional(),
  employmentStatus: z.string().nullable().optional(),
  division: z.object({ id: z.number().int(), name: z.string().nullable().optional() }).nullable().optional(),
});

const QuotaCounter = z.object({ limit: z.number().int(), remaining: z.number().int() });
export const QuotaSchema = z.object({ sends: QuotaCounter, broadcasts: QuotaCounter, resetsAt: z.string() });
const Unmatched = z.object({
  workerIds: z.array(z.number().int()).default([]),
  phones: z.array(z.string()).default([]),
  registers: z.array(z.string()).default([]),
  tinNumbers: z.array(z.string()).default([]),
  divisionIds: z.array(z.number().int()).default([]),
});
const SentSchema = z.object({
  notificationId: z.number().int(),
  recipientCount: z.number().int(),
  unmatched: Unmatched,
  quota: QuotaSchema.optional(),
  duplicate: z.boolean().optional(),
});

export type TimelyCompany = { id: number; name: string | null };
export type TimelyWorker = {
  workerId: number;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  position: string | null;
  employmentStatus: string | null;
  division: { id: number; name: string | null } | null;
};
export type TimelyQuota = z.infer<typeof QuotaSchema>;
/**
 * fieldIssues: documented field -> number of items where it was missing or had the wrong type.
 * unknownFields: field names present in the response but not in the OpenAPI EmployeeListItem
 * (structure only — values are never kept). Both are empty when the response matches the docs.
 */
export type EmployeeListResult = { workers: TimelyWorker[]; invalid: number; fieldIssues?: Record<string, number>; unknownFields?: string[] };

/** Every field of the documented EmployeeListItem (OpenAPI v1.0.0). Only a subset is stored. */
export const DOCUMENTED_EMPLOYEE_FIELDS = ["workerId", "firstname", "lastname", "phone", "register", "tinNumber", "position", "isFullTime", "employmentStatus", "division", "annualLeave"] as const;

export type SendInput = { title: string; body: string; workerIds: number[]; idempotencyKey: string };
export type SendResult =
  | { ok: true; notificationId: number; recipientCount: number; unmatchedWorkerIds: number[]; duplicate: boolean; quota: TimelyQuota | null }
  | {
      ok: false;
      httpStatus: number | null;
      kind: "auth" | "scope" | "validation" | "conflict" | "no_match" | "rate" | "server" | "network" | "invalid_response";
      message: string;
      retryAfterSec?: number;
      quota?: TimelyQuota | null;
      unmatchedWorkerIds?: number[];
    };

// ------------------------------------------------------------------ http

let tokenCache: { token: string; expiresAt: number; keyHash: string; scopes: string[] } | null = null;

export function clearTimelyTokenCache() {
  tokenCache = null;
}

export const keyFingerprint = (k: string) => crypto.createHash("sha256").update(k).digest("hex");

type HttpOut = { status: number | null; json: z.infer<typeof Envelope> | null; raw: unknown; headers: Headers | null; networkError?: string };

async function http(path: string, init: RequestInit, operation: string): Promise<HttpOut> {
  const { baseUrl } = timelyEnv();
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, { ...init, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    const name = e instanceof Error ? e.name : "error";
    await logIntegration({ integration: "TIMELY", operation, level: "ERROR", message: `Сүлжээний алдаа (${name})`, durationMs: Date.now() - started });
    return { status: null, json: null, raw: null, headers: null, networkError: name };
  }
  let raw: unknown = null;
  try {
    raw = await res.json();
  } catch {
    raw = null;
  }
  const parsed = Envelope.safeParse(raw);
  const json = parsed.success ? parsed.data : null;
  const ok = res.ok && json?.success === true;
  await logIntegration({
    integration: "TIMELY",
    operation,
    level: ok ? "INFO" : res.status === 429 ? "WARN" : "ERROR",
    message: ok ? "Амжилттай" : `HTTP ${res.status}`,
    httpStatus: res.status,
    durationMs: Date.now() - started,
  });
  return { status: res.status, json, raw, headers: res.headers };
}

function retryAfter(h: Headers | null): number | undefined {
  const v = parseInt(h?.get("retry-after") ?? "", 10);
  return Number.isFinite(v) && v >= 0 ? v : undefined;
}

function requireKey(): string {
  const { apiKey } = timelyEnv();
  if (!apiKey) throw new TimelyError("Timely API түлхүүр тохируулаагүй байна.", null, "config");
  return apiKey;
}

/** Exchange the API key for an access token, cached until shortly before expiry. */
export async function getAccessToken(force = false): Promise<{ token: string; scopes: string[] }> {
  const apiKey = requireKey();
  const keyHash = keyFingerprint(apiKey);
  if (!force && tokenCache && tokenCache.keyHash === keyHash && tokenCache.expiresAt > Date.now() + 60_000) {
    return { token: tokenCache.token, scopes: tokenCache.scopes };
  }
  const r = await http("/auth/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey }) }, "auth/token");
  if (r.status === null) throw new TimelyError("Timely-тэй холбогдож чадсангүй (сүлжээ).", null, "network");
  if (r.status === 429) throw new TimelyError("Токен авах хүсэлт хэт олон байна. Түр хүлээнэ үү.", 429, "rate", retryAfter(r.headers));
  if (r.status === 401) throw new TimelyError("Timely API түлхүүр буруу эсвэл идэвхгүй байна.", 401, "auth");
  if (r.status !== 200 || !r.json?.success) throw new TimelyError(`Timely токен олгосонгүй (HTTP ${r.status}).`, r.status, r.status >= 500 ? "server" : "validation");
  const t = TokenResult.safeParse(r.json.result);
  if (!t.success) throw new TimelyError("Timely-н хариу баримт бичигтэй тохирохгүй байна (token).", r.status, "invalid_response");
  tokenCache = { token: t.data.accessToken, expiresAt: Date.now() + t.data.expiresIn * 1000, keyHash, scopes: t.data.scopes };
  return { token: t.data.accessToken, scopes: t.data.scopes };
}

async function getWithToken(path: string, operation: string): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { token } = await getAccessToken(attempt > 0);
    const r = await http(path, { method: "GET", headers: { Authorization: `Bearer ${token}` } }, operation);
    if (r.status === null) throw new TimelyError("Timely-тэй холбогдож чадсангүй (сүлжээ).", null, "network");
    if (r.status === 401 && attempt === 0) {
      clearTimelyTokenCache(); // expired/revoked token: exchange once more
      continue;
    }
    if (r.status === 401) throw new TimelyError("Timely нэвтрэлт амжилтгүй (401).", 401, "auth");
    if (r.status === 403) throw new TimelyError("Timely түлхүүрт энэ үйлдлийн эрх (scope) олгогдоогүй байна.", 403, "scope");
    if (r.status === 429) throw new TimelyError("Timely хүсэлтийн хязгаарт хүрлээ. Түр хүлээнэ үү.", 429, "rate", retryAfter(r.headers));
    if (r.status === 404) throw new TimelyError("Timely-д олдсонгүй (404).", 404, "not_found");
    if (r.status !== 200 || !r.json || r.json.success !== true) {
      throw new TimelyError(`Timely алдаа (HTTP ${r.status}).`, r.status, (r.status ?? 0) >= 500 ? "server" : "validation");
    }
    return r.json.result;
  }
  throw new TimelyError("Timely нэвтрэлт амжилтгүй.", 401, "auth");
}

// ------------------------------------------------------------------ operations

export async function fetchCompany(): Promise<TimelyCompany> {
  const res = CompanySchema.safeParse(await getWithToken("/company", "company"));
  if (!res.success) throw new TimelyError("Timely-н хариу баримт бичигтэй тохирохгүй байна (company).", 200, "invalid_response");
  return { id: res.data.id, name: res.data.name ?? null };
}

/** GET /employees — returns allowlisted fields only; `invalid` counts records that failed validation. */
export async function fetchEmployees(): Promise<EmployeeListResult> {
  const result = await getWithToken("/employees", "employees");
  if (!Array.isArray(result)) throw new TimelyError("Timely-н хариу баримт бичигтэй тохирохгүй байна (employees).", 200, "invalid_response");
  return parseEmployeeList(result);
}

export function parseEmployeeList(items: unknown[]): EmployeeListResult {
  const workers: TimelyWorker[] = [];
  const fieldIssues: Record<string, number> = {};
  const unknown = new Set<string>();
  const documented = new Set<string>(DOCUMENTED_EMPLOYEE_FIELDS);
  let invalid = 0;
  for (const item of items) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const k of Object.keys(item)) if (!documented.has(k)) unknown.add(k.slice(0, 40));
    }
    const p = EmployeeSchema.safeParse(item);
    if (!p.success) {
      invalid++;
      for (const issue of p.error.issues) {
        const field = String(issue.path[0] ?? "(бичлэг)");
        fieldIssues[field] = (fieldIssues[field] ?? 0) + 1;
      }
      continue;
    }
    const e = p.data;
    workers.push({
      workerId: e.workerId,
      firstName: e.firstname?.trim() || null,
      lastName: e.lastname?.trim() || null,
      phone: e.phone ?? null,
      position: e.position?.trim() || null,
      employmentStatus: e.employmentStatus?.trim() || null,
      division: e.division ? { id: e.division.id, name: e.division.name?.trim() || null } : null,
    });
  }
  return { workers, invalid, fieldIssues, unknownFields: [...unknown].sort().slice(0, 30) };
}

/** POST /notifications with the API key itself (documented) and an Idempotency-Key. */
export async function sendNotification(input: SendInput): Promise<SendResult> {
  const apiKey = requireKey();
  const body = {
    title: input.title.slice(0, 255),
    body: input.body.slice(0, 2000),
    to: { workerIds: Array.from(new Set(input.workerIds)).slice(0, 1000) },
  };
  const r = await http(
    "/notifications",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "Idempotency-Key": input.idempotencyKey.slice(0, 255) },
      body: JSON.stringify(body),
    },
    "notifications",
  );
  const msg = r.json?.message ?? "";
  const resultObj = (r.raw && typeof r.raw === "object" ? (r.raw as { result?: unknown }).result : undefined) as Record<string, unknown> | undefined;
  const quota = resultObj?.quota ? (QuotaSchema.safeParse(resultObj.quota).data ?? null) : null;
  if (r.status === null) return { ok: false, httpStatus: null, kind: "network", message: `Сүлжээний алдаа (${r.networkError})` };
  if (r.status === 200 && r.json?.success === true) {
    const s = SentSchema.safeParse(r.json.result);
    if (!s.success) return { ok: false, httpStatus: 200, kind: "invalid_response", message: "Timely-н хариу баримт бичигтэй тохирохгүй байна." };
    return {
      ok: true,
      notificationId: s.data.notificationId,
      recipientCount: s.data.recipientCount,
      unmatchedWorkerIds: s.data.unmatched.workerIds,
      duplicate: s.data.duplicate === true,
      quota: s.data.quota ?? null,
    };
  }
  switch (r.status) {
    case 400:
      return { ok: false, httpStatus: 400, kind: "validation", message: msg || "Хүсэлтийн өгөгдөл буруу" };
    case 401:
      return { ok: false, httpStatus: 401, kind: "auth", message: msg || "Түлхүүр буруу эсвэл идэвхгүй" };
    case 403:
      return { ok: false, httpStatus: 403, kind: "scope", message: msg || "notification:send эрх олгогдоогүй" };
    case 409:
      return { ok: false, httpStatus: 409, kind: "conflict", message: msg || "Ижил Idempotency-Key-тэй хүсэлт боловсруулагдаж байна", retryAfterSec: 30 };
    case 422: {
      const un = Unmatched.safeParse((resultObj as { unmatched?: unknown } | undefined)?.unmatched);
      return { ok: false, httpStatus: 422, kind: "no_match", message: msg || "Идэвхтэй ажилтан олдсонгүй", unmatchedWorkerIds: un.success ? un.data.workerIds : [] };
    }
    case 429:
      return { ok: false, httpStatus: 429, kind: "rate", message: msg || "Хязгаарт хүрсэн", retryAfterSec: retryAfter(r.headers) ?? 60, quota };
    default:
      if (r.status === 200) return { ok: false, httpStatus: 200, kind: "invalid_response", message: msg || "success=false" };
      return { ok: false, httpStatus: r.status, kind: r.status >= 500 ? "server" : "validation", message: msg || `HTTP ${r.status}` };
  }
}

// ------------------------------------------------------------------ attendance (attendance:read)

/**
 * Documented AttendanceDay fields only. `requests` is an engine object whose
 * inner structure is NOT documented, so it is reduced to: "none" (null, [] or
 * {}), "present" (anything else) or "unknown" (field missing). Everything
 * else in the response (register, tinNumber, phone, attdData ...) is dropped.
 */
const AttendanceDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  clockIn: z.string().nullable().optional(),
  clockOut: z.string().nullable().optional(),
  requests: z.unknown().optional(),
});
const EmployeeAttendanceSchema = z.object({ workerId: z.number().int(), attendance: z.array(z.unknown()) });

export type RequestsState = "none" | "present" | "unknown";
export type TimelyAttendanceDay = { date: string; clockIn: string | null; clockOut: string | null; requests: RequestsState };

export function requestsState(day: Record<string, unknown>): RequestsState {
  if (!("requests" in day)) return "unknown";
  const v = day.requests;
  if (v === null) return "none";
  if (Array.isArray(v)) return v.length ? "present" : "none";
  if (typeof v === "object") return Object.keys(v as object).length ? "present" : "none";
  return "unknown";
}

export function parseAttendanceDays(items: unknown[]): { days: TimelyAttendanceDay[]; invalid: number } {
  const days: TimelyAttendanceDay[] = [];
  let invalid = 0;
  for (const item of items) {
    const p = AttendanceDaySchema.safeParse(item);
    if (!p.success) {
      invalid++;
      continue;
    }
    days.push({
      date: p.data.date.slice(0, 10),
      clockIn: p.data.clockIn?.trim() || null,
      clockOut: p.data.clockOut?.trim() || null,
      requests: requestsState(item as Record<string, unknown>),
    });
  }
  return { days, invalid };
}

/** GET /employees/attendance for one worker and a date range (YYYY-MM-DD, Ulaanbaatar time). */
export async function fetchEmployeeAttendance(workerId: number, dateFrom: string, dateTo: string): Promise<{ workerId: number; days: TimelyAttendanceDay[]; invalid: number }> {
  const q = new URLSearchParams({ dateFrom, dateTo, workerId: String(workerId) });
  const res = EmployeeAttendanceSchema.safeParse(await getWithToken(`/employees/attendance?${q}`, "employees/attendance"));
  if (!res.success) throw new TimelyError("Timely-н хариу баримт бичигтэй тохирохгүй байна (attendance).", 200, "invalid_response");
  if (res.data.workerId !== workerId) throw new TimelyError("Timely өөр ажилтны ирц буцаалаа.", 200, "invalid_response");
  return { workerId, ...parseAttendanceDays(res.data.attendance) };
}

// Timely EmployeeAttendanceSummary. Zod strips register and other unneeded identifiers.
const AttendanceSummarySchema = z.object({
  workerId: z.number().int().positive(),
  workerName: z.string().nullish(),
  division: z.string().nullish(),
  position: z.string().nullish(),
  supposedWorkDays: z.number(),
  supposedWorkHours: z.number(),
  workedDays: z.number(),
  workedHours: z.number(),
  supposedWorkDaysOfMonth: z.number(),
});

export async function fetchAttendanceSummary(
  identity: { workerId: number } | { phone: string }, dateFrom: string, dateTo: string,
) {
  const validDate = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
  if (!validDate(dateFrom) || !validDate(dateTo) || dateFrom > dateTo) {
    throw new TimelyError("Эхлэх болон дуусах огноогоо шалгана уу.", null, "validation");
  }
  const query = new URLSearchParams({ dateFrom, dateTo });
  if ("workerId" in identity) {
    if (!Number.isSafeInteger(identity.workerId) || identity.workerId < 1) throw new TimelyError("Timely ажилтны дугаар буруу байна.", null, "validation");
    query.set("workerId", String(identity.workerId));
  } else {
    const phone = identity.phone.replace(/[\s()-]/g, "").replace(/^\+?976(?=\d{8}$)/, "");
    if (!/^\d{8}$/.test(phone)) throw new TimelyError("Утасны 8 оронтой дугаар оруулна уу.", null, "validation");
    query.set("phone", phone);
  }
  const summary = AttendanceSummarySchema.safeParse(await getWithToken(`/employees/attendance-summary?${query}`, "employees/attendance-summary"));
  if (!summary.success || ("workerId" in identity && summary.data.workerId !== identity.workerId)) {
    throw new TimelyError("Timely ирцийн товчооны хариу тохирохгүй байна.", 200, "invalid_response");
  }
  return summary.data;
}

const RequestTypeSchema = z.object({
  id: z.number().int(),
  code: z.string(),
  name: z.string().nullable().optional(),
  group: z.object({ code: z.string(), name: z.string().nullable().optional() }).nullable().optional(),
});
export type TimelyRequestType = { id: number; code: string; name: string | null; groupCode: string | null };

/** GET /request-types — company request types (code is the stable key). */
export async function fetchRequestTypes(): Promise<TimelyRequestType[]> {
  const result = await getWithToken("/request-types?lang=mn", "request-types");
  if (!Array.isArray(result)) throw new TimelyError("Timely-н хариу баримт бичигтэй тохирохгүй байна (request-types).", 200, "invalid_response");
  const out: TimelyRequestType[] = [];
  for (const item of result) {
    const p = RequestTypeSchema.safeParse(item);
    if (p.success) out.push({ id: p.data.id, code: p.data.code, name: p.data.name ?? null, groupCode: p.data.group?.code ?? null });
  }
  return out;
}
