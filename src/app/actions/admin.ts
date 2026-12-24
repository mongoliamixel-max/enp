"use server";
// Management (SYSTEM_ADMIN) actions. Every action re-checks the role on the
// server, validates its input, writes an audit record and returns a short
// Mongolian message (never a raw error or provider response).
import { redirect, unstable_rethrow } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { guardMutation, requireUser } from "@/server/auth";
import { AccessError, isAdmin } from "@/server/access";
import { issueActivationCode } from "@/server/activation";
import { deactivateEmployee, reactivateEmployee, setDirectManager, setEmployeeFlags, setManagerScope, setRoles } from "@/server/employees";
import { filterEligible } from "@/server/directory";
import { getSetting, getAllowlist, NOTIFY_TEST_LIMIT, setSetting } from "@/server/settings";
import { notificationsLive, checkAttendanceAccess, testConnection, requestAutomationSupported } from "@/server/timely/service";
import { syncEmployees } from "@/server/timely/sync";
import { previewEmployeeSync, type SyncPreview } from "@/server/timely/sync-preview";
import { dispatchNotifications, enqueue, kickDispatcher, retryNotification } from "@/server/notifications/outbox";
import { createSchedule, runScheduleNow, sendNow, setScheduleStatus, updateSchedule } from "@/server/notifications/schedules";
import { isRuleEvent, saveRule } from "@/server/notifications/rules";
import { pushConfig, revokeSubscriptions } from "@/server/push/webpush";
import { isChannel, safeAppPath } from "@/lib/notify-links";
import { ATTENDANCE_RULES, runAttendanceRule, type AttendanceRuleKey } from "@/server/automation/attendance";
import { runJobs } from "@/server/scheduler";
import { fetchAttendanceSummary, TimelyError } from "@/server/timely/client";
import { timelyEnv, timelyMode } from "@/server/env";
import { DomainError, withUniqueCode } from "@/server/tasks";
import { normalizePhone } from "@/lib/format";
import { run, str } from "@/app/actions/run";

async function admin() {
  const u = await requireUser();
  if (!isAdmin(u)) {
    await audit(u.id, "ACCESS_DENIED", "ROLE", "SYSTEM_ADMIN");
    throw new AccessError();
  }
  guardMutation(u);
  return u;
}

const M = ["/management"]; // revalidate the whole management area (layout)
const ids = (fd: FormData, key: string) => fd.getAll(key).map(String).filter(Boolean);
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const clampInt = (v: string, min: number, max: number, d: number) => {
  const n = parseInt(v, 10);
  return String(Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d);
};

// ------------------------------------------------------------------ Timely connection

export async function testConnectionAction(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const r = await testConnection();
    await audit(a.id, "TIMELY_CONNECTION_TEST", "INTEGRATION", "TIMELY", { ok: r.ok, mode: r.mode, scopes: r.scopes });
    if (!r.ok) throw new DomainError(r.message);
    return r.companyName ? `${r.message} (${r.companyName})` : r.message;
  }, M);
}

export async function syncEmployeesAction(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const r = await syncEmployees(a.id);
    if (!r.ok) throw new DomainError(r.message);
    const extra = [r.deactivated ? `${r.deactivated} хандалт хаасан` : "", r.held ? `${r.held} хандалтыг шалгахаар үлдээсэн` : ""].filter(Boolean).join(", ");
    return extra ? `${r.message} ${extra}.` : r.message;
  }, M);
}

export type SyncPreviewState = { ok: boolean; message: string; preview?: SyncPreview; at?: number } | null;

/** Read-only comparison of Timely employees with the local table (nothing is changed). */
export async function previewSyncAction(_: SyncPreviewState): Promise<SyncPreviewState> {
  try {
    const a = await admin();
    const preview = await previewEmployeeSync();
    await audit(a.id, "EMPLOYEE_SYNC_PREVIEW", "INTEGRATION", "TIMELY", { ok: preview.ok, fetched: preview.fetched, invalid: preview.invalid });
    return { ok: preview.ok, message: preview.message, preview, at: Date.now() };
  } catch (e) {
    unstable_rethrow(e); // keep Next.js redirects (e.g. signed out -> /login)
    if (e instanceof AccessError) return { ok: false, message: "Энэ үйлдлийг хийх эрх танд алга." };
    console.error("[sync-preview]", e instanceof Error ? e.message : e);
    return { ok: false, message: "Шалгах үед алдаа гарлаа. Дахин оролдоно уу." };
  }
}

export async function attendanceSummaryAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const actor = await admin();
    if (timelyMode() !== "live") throw new DomainError("Timely-ийн бодит холболт шаардлагатай.");
    const from = str(fd, "dateFrom");
    const to = str(fd, "dateTo");
    const value = str(fd, "identifier").trim();
    const byId = str(fd, "lookup") === "workerId";
    if (byId && !/^\d+$/.test(value)) throw new DomainError("Timely ажилтны дугаарыг шалгана уу.");
    try {
      const r = await fetchAttendanceSummary(byId ? { workerId: Number(value) } : { phone: value }, from, to);
      await audit(actor.id, "TIMELY_ATTENDANCE_SUMMARY", "INTEGRATION", "TIMELY", { from, to });
      const name = [r.workerName, r.division, r.position].filter(Boolean).join(" · ");
      return [name, `${from} – ${to}`, `Ажилласан ${r.workedDays} өдөр, ${r.workedHours} цаг`,
        `Ажиллавал зохих ${r.supposedWorkDays} өдөр, ${r.supposedWorkHours} цаг`,
        `Сарын ажлын өдөр ${r.supposedWorkDaysOfMonth}`].filter(Boolean).join(" · ");
    } catch (error) {
      if (!(error instanceof TimelyError)) throw error;
      if (error.kind === "scope") throw new DomainError("Timely түлхүүрт attendance:read эрх шаардлагатай.");
      if (error.kind === "not_found") throw new DomainError("Ажилтан олдсонгүй.");
      throw new DomainError(error.httpStatus === null ? error.message : "Ирцийн товчоо авч чадсангүй. Дугаар, огноо болон холболтоо шалгана уу.");
    }
  }, []);
}

export async function checkAttendanceAction(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const r = await checkAttendanceAccess();
    await audit(a.id, "TIMELY_ATTENDANCE_CHECK", "INTEGRATION", "TIMELY", { ok: r.ok });
    if (!r.ok) throw new DomainError(r.message);
    return r.message;
  }, M);
}

export async function saveSyncSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await setSetting("sync.autoEnabled", fd.get("autoEnabled") === "on" ? "true" : "false", a.id);
    await setSetting("sync.autoDeactivate", fd.get("autoDeactivate") === "on" ? "true" : "false", a.id);
    await setSetting("sync.intervalMinutes", clampInt(str(fd, "intervalMinutes"), 5, 10080, 15), a.id);
    await setSetting("sync.missingThreshold", clampInt(str(fd, "missingThreshold"), 1, 10, 2), a.id);
    await audit(a.id, "SETTINGS_CHANGED", "SETTINGS", "sync");
    return "Синкийн тохиргоог хадгаллаа.";
  }, M);
}

// ------------------------------------------------------------------ notification activation

export async function activateNotificationsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    if (str(fd, "confirm").trim().toUpperCase() !== "ИДЭВХЖҮҮЛЭХ") throw new DomainError("Баталгаажуулахын тулд ИДЭВХЖҮҮЛЭХ гэж бичнэ үү.");
    const t = timelyEnv();
    if (!t.apiKey || t.mock) throw new DomainError("Жинхэнэ Timely API түлхүүр тохируулаагүй байна.");
    if (!t.notificationsEnabled) throw new DomainError("Сервер дээр TIMELY_NOTIFICATIONS_ENABLED=true биш байна.");
    await setSetting("timely.notificationsActivated", "true", a.id);
    await audit(a.id, "NOTIFICATIONS_ACTIVATED", "INTEGRATION", "TIMELY");
    return "Жинхэнэ мэдэгдэл идэвхжлээ (туршилтын горимд зөвхөн сонгосон ажилтнуудад).";
  }, M);
}

export async function deactivateNotificationsAction(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await setSetting("timely.notificationsActivated", "false", a.id);
    await audit(a.id, "NOTIFICATIONS_DEACTIVATED", "INTEGRATION", "TIMELY");
    return "Жинхэнэ мэдэгдлийг зогсоолоо. Одоо зөвхөн бүртгэнэ.";
  }, M);
}

export async function setTestModeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const on = str(fd, "mode") !== "off";
    if (!on && str(fd, "confirm").trim().toUpperCase() !== "БҮГД") throw new DomainError("Бүх ажилтанд илгээхийн тулд БҮГД гэж бичнэ үү.");
    await setSetting("timely.notifyTestMode", on ? "true" : "false", a.id);
    await audit(a.id, on ? "NOTIFY_TEST_MODE_ON" : "NOTIFY_TEST_MODE_OFF", "INTEGRATION", "TIMELY");
    return on ? "Туршилтын горим асаалаа." : "Туршилтын горим унтарлаа: мэдэгдэл сонгосон бүх хүлээн авагчид очно.";
  }, M);
}

export async function setAllowlistAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const chosen = Array.from(new Set(ids(fd, "allow")));
    if (chosen.length > NOTIFY_TEST_LIMIT) throw new DomainError(`Туршилтад ${NOTIFY_TEST_LIMIT}-аас олон ажилтан сонгох боломжгүй.`);
    const valid = await filterEligible(a, "notify", chosen);
    await setSetting("timely.notifyAllowlist", JSON.stringify(valid), a.id);
    await audit(a.id, "NOTIFY_ALLOWLIST_CHANGED", "INTEGRATION", "TIMELY", { count: valid.length });
    return `Туршилтын жагсаалт: ${valid.length} ажилтан.`;
  }, M);
}

/** A real test notification only to ONE explicitly selected, confirmed recipient. */
export async function sendTestNotificationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const [employeeId] = await filterEligible(a, "notify", ids(fd, "employeeId").slice(0, 1));
    if (!employeeId) throw new DomainError("Хүлээн авагчийг сонгоно уу (Timely-тэй холбогдсон идэвхтэй ажилтан).");
    if (fd.get("confirmTest") !== "on") throw new DomainError("Сонгосон хүнд туршилтын мэдэгдэл илгээхийг баталгаажуулна уу.");
    if (!await notificationsLive()) throw new DomainError("Эхлээд бодит илгээлтийг идэвхжүүлнэ үү.");
    if (await getSetting("timely.notifyTestMode") !== "false" && !(await getAllowlist()).includes(employeeId)) {
      throw new DomainError("Энэ ажилтныг туршилтын жагсаалтад нэмнэ үү.");
    }
    const key = `TEST:${employeeId}:${Date.now()}`;
    await enqueue(prisma, [{ event: "TEST", employeeId, dedupeKey: key, source: "TEST", createdById: a.id }]);
    await audit(a.id, "NOTIFICATION_TEST", "EMPLOYEE", employeeId);
    await dispatchNotifications();
    const n = await prisma.notification.findUnique({ where: { dedupeKey: key } });
    const allow = await getAllowlist();
    const extra = n?.status === "SKIPPED" && !allow.includes(employeeId) ? " Туршилтын жагсаалтад нэмнэ үү." : "";
    if (n?.status === "FAILED") throw new DomainError(`Амжилтгүй: ${n.statusNote ?? ""}`);
    return `Үр дүн: ${n?.statusNote ?? n?.status ?? "дараалалд"}.${extra}`;
  }, M);
}

export async function retryNotificationAction(id: string, _: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    if (!(await retryNotification(id, a.id))) throw new DomainError("Энэ мэдэгдлийг дахин илгээх боломжгүй.");
    await dispatchNotifications();
    return "Дахин илгээхээр дараалалд орууллаа.";
  }, M);
}

export async function retryBatchAction(batchId: string, _: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const failed = await prisma.notification.findMany({ where: { batchId, status: "FAILED", retryable: true }, select: { id: true }, take: 1000 });
    let n = 0;
    for (const f of failed) if (await retryNotification(f.id, a.id)) n++;
    if (!n) throw new DomainError("Дахин илгээх боломжтой мэдэгдэл алга.");
    await dispatchNotifications();
    return `${n} мэдэгдлийг дахин дараалалд орууллаа.`;
  }, M);
}

export async function resumeQueueAction(_: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await setSetting("timely.notifyPausedUntil", "", a.id);
    await setSetting("timely.notifyPauseReason", "", a.id);
    await audit(a.id, "NOTIFY_QUEUE_RESUMED", "INTEGRATION", "TIMELY");
    await dispatchNotifications();
    return "Мэдэгдлийн дарааллыг үргэлжлүүллээ.";
  }, M);
}

// ------------------------------------------------------------------ automation rules

const RULE_KEYS = [...ATTENDANCE_RULES, "TIMELY_REQUEST_NEW"] as const;

export async function saveAutomationRuleAction(key: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    if (!(RULE_KEYS as readonly string[]).includes(key)) throw new DomainError("Тохиргоо олдсонгүй.");
    const enabled = fd.get("enabled") === "on";
    if (key === "TIMELY_REQUEST_NEW" && enabled && !requestAutomationSupported()) {
      throw new DomainError("Timely OpenAPI хүсэлтийн жагсаалт, батлах хүнийг өгдөггүй тул энэ автоматжуулалтыг асаах боломжгүй.");
    }
    const firstTime = str(fd, "firstTime");
    const secondTime = str(fd, "secondTime");
    const isAttendance = key !== "TIMELY_REQUEST_NEW";
    if (isAttendance) {
      if (!TIME_RE.test(firstTime)) throw new DomainError("Эхний сануулгын цагийг ЦЦ:ММ хэлбэрээр оруулна уу.");
      if (secondTime && !TIME_RE.test(secondTime)) throw new DomainError("Давтан сануулгын цагийг ЦЦ:ММ хэлбэрээр оруулна уу.");
      if (secondTime && secondTime <= firstTime) throw new DomainError("Давтан сануулга эхнийхээсээ хойш байх ёстой.");
    }
    const weekdays = Array.from(new Set(ids(fd, "weekdays").map(Number).filter((n) => n >= 0 && n <= 6))).sort().join(",");
    if (isAttendance && !weekdays) throw new DomainError("Дор хаяж нэг ажлын өдөр сонгоно уу.");
    const scope = ["ALL", "DEPARTMENTS", "EMPLOYEES"].includes(str(fd, "scope")) ? str(fd, "scope") : "ALL";
    const deptIds = (await prisma.department.findMany({ where: { id: { in: ids(fd, "departments") } }, select: { id: true } })).map((d) => d.id);
    const empIds = await filterEligible(a, "automation", ids(fd, "employees"));
    if (scope === "DEPARTMENTS" && !deptIds.length) throw new DomainError("Хэлтэс сонгоно уу.");
    if (scope === "EMPLOYEES" && !empIds.length) throw new DomainError("Ажилтан сонгоно уу.");
    const text = (k: string, max: number, required: boolean) => {
      const v = str(fd, k).trim();
      if (required && !v) throw new DomainError("Мэдэгдлийн гарчиг, текстийг бөглөнө үү.");
      if (v.length > max) throw new DomainError(`Текст ${max} тэмдэгтээс ихгүй байна.`);
      return v || null;
    };
    const data = {
      enabled,
      firstTime: isAttendance ? firstTime : null,
      secondTime: isAttendance ? secondTime || null : null,
      weekdays: weekdays || "1,2,3,4,5",
      scope,
      departmentIds: JSON.stringify(deptIds),
      employeeIds: JSON.stringify(empIds),
      title1: text("title1", 255, true)!,
      body1: text("body1", 2000, true)!,
      title2: text("title2", 255, false),
      body2: text("body2", 2000, false),
      updatedById: a.id,
    };
    await prisma.automationRule.update({ where: { key }, data });
    await audit(a.id, enabled ? "AUTOMATION_SAVED_ENABLED" : "AUTOMATION_SAVED_DISABLED", "AUTOMATION", key, { scope, weekdays, firstTime, secondTime });
    return enabled ? "Хадгаллаа. Автоматжуулалт идэвхтэй." : "Хадгаллаа. Автоматжуулалт идэвхгүй.";
  }, M);
}

/** Read-only preview: which employees WOULD get stage N right now (no writes, nothing sent). */
export async function previewAutomationAction(key: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await admin();
    if (!(ATTENDANCE_RULES as readonly string[]).includes(key)) throw new DomainError("Энэ автоматжуулалтыг урьдчилан шалгах боломжгүй.");
    const stage = str(fd, "stage") === "2" ? 2 : 1;
    const r = await runAttendanceRule(key as AttendanceRuleKey, new Date(), { dryRun: true, forceStage: stage, ignoreEnabled: true });
    if (r.status === "SKIPPED") throw new DomainError(`Шалгах боломжгүй: ${r.reason}`);
    const reasons = Object.entries(r.skipped)
      .map(([k, v]) => `${SKIP_LABELS[k] ?? k}: ${v}`)
      .join(", ");
    const head = `Урьдчилсан шалгалт (${stage}-р сануулга, одоо): ${r.candidates} ажилтан шалгасан, ${r.reminded} хүнд илгээгдэх байсан.`;
    if (r.status === "ERROR") throw new DomainError(`${head} Timely алдаа: ${r.reason}`);
    return reasons ? `${head} Алгассан — ${reasons}.` : head;
  }, M);
}

const SKIP_LABELS: Record<string, string> = {
  RECORDED: "цаг бүртгэгдсэн",
  HAS_REQUEST: "хүсэлт/чөлөөтэй",
  REQUESTS_UNREADABLE: "хүсэлтийн мэдээлэл тодорхойгүй",
  NO_CHECK_IN: "ирсэн цаггүй",
  NO_DATA: "өнөөдрийн ирц алга",
  API_ERROR: "Timely алдаа",
  NOT_IN_TIMELY: "Timely-д олдсонгүй",
  NOT_CHECKED: "шалгаагүй",
  CALL_LIMIT: "хязгаар",
  ALREADY_SENT: "өмнө илгээсэн",
};

// ------------------------------------------------------------------ employees

export type CodeState = { ok: boolean; message: string; code?: string; expiresAt?: string } | null;

export async function issueCodeAction(employeeId: string, _: CodeState): Promise<CodeState> {
  try {
    const a = await admin();
    const r = await issueActivationCode(employeeId, a.id);
    return { ok: true, message: r.purpose === "RESET" ? "Нууц үг сэргээх код" : "Идэвхжүүлэх код", code: r.code, expiresAt: r.expiresAt.toISOString() };
  } catch (e) {
    return { ok: false, message: e instanceof DomainError || e instanceof AccessError ? e.message : "Алдаа гарлаа. Дахин оролдоно уу." };
  }
}

export async function setRolesAction(employeeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await setRoles(employeeId, a.id, fd.getAll("roles").map(String));
    return "Эрхийг хадгаллаа.";
  }, M);
}

export async function setScopeAction(employeeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await setManagerScope(employeeId, a.id, ids(fd, "departments"));
    return "Хариуцах хэлтсийг хадгаллаа.";
  }, M);
}

export async function setManagerAction(employeeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const requested = ids(fd, "managerId").slice(0, 1);
    const [managerId] = requested.length ? await filterEligible(a, "manager", requested) : [];
    if (requested.length && !managerId) throw new DomainError("Сонгосон хүн менежер эрхгүй эсвэл идэвхгүй байна.");
    await setDirectManager(employeeId, a.id, managerId ?? null);
    return "Хариуцсан удирдлагыг хадгаллаа.";
  }, M);
}

export async function setFlagsAction(employeeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await setEmployeeFlags(employeeId, a.id, { assignable: fd.get("assignable") === "on", notificationsEnabled: fd.get("notificationsEnabled") === "on" });
    return "Тохиргоог хадгаллаа.";
  }, M);
}

export async function deactivateAction(employeeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const status = str(fd, "status") === "SUSPENDED" ? "SUSPENDED" : "TERMINATED";
    await deactivateEmployee(employeeId, a.id, str(fd, "reason").trim() || "Админ хаасан", status);
    return "Хандалтыг хаалаа. Бүх төхөөрөмжөөс гаргалаа.";
  }, M);
}

export async function reactivateAction(employeeId: string, _: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await reactivateEmployee(employeeId, a.id);
    return "Хандалтыг сэргээлээ.";
  }, M);
}

export async function createEmployeeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let id = "";
  const res = await run(async () => {
    const a = await admin();
    const lastName = str(fd, "lastName").trim();
    const firstName = str(fd, "firstName").trim();
    if (firstName.length < 2) throw new DomainError("Нэрийг бичнэ үү.");
    const dept = str(fd, "departmentId");
    const role = await prisma.role.findUniqueOrThrow({ where: { code: "EMPLOYEE" } });
    const emp = await withUniqueCode("M", (code) =>
      prisma.employee.create({
        data: {
          employeeCode: code,
          firstName,
          lastName: lastName || null,
          fullName: [lastName, firstName].filter(Boolean).join(" ").slice(0, 120),
          position: str(fd, "position").trim().slice(0, 120) || null,
          phone: normalizePhone(str(fd, "phone")),
          departmentId: dept || null,
          dataSource: "MANUAL",
          roles: { create: { roleId: role.id } },
        },
      }),
    );
    id = emp.id;
    await audit(a.id, "EMPLOYEE_CREATED", "EMPLOYEE", emp.id, { source: "MANUAL" });
  }, M);
  if (res?.ok) redirect(`/management/employees/${id}?ok=employee_created`);
  return res;
}

export async function createDepartmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const name = str(fd, "name").trim();
    if (name.length < 2) throw new DomainError("Хэлтсийн нэрийг бичнэ үү.");
    if (await prisma.department.findUnique({ where: { name } })) throw new DomainError("Ийм нэртэй хэлтэс байна.");
    const d = await withUniqueCode("D", (code) => prisma.department.create({ data: { name: name.slice(0, 120), code } }));
    await audit(a.id, "DEPARTMENT_CREATED", "DEPARTMENT", d.id);
    return "Хэлтэс нэмэгдлээ.";
  }, M);
}

// ------------------------------------------------------------------ manual & scheduled notifications

function messageInput(fd: FormData) {
  return {
    title: str(fd, "title"),
    body: str(fd, "body"),
    recipientIds: ids(fd, "recipients"),
    confirmCount: str(fd, "confirmCount").trim() || undefined,
    repeat: str(fd, "repeat") || "ONCE",
    date: str(fd, "date"),
    time: str(fd, "time"),
    weekdays: ids(fd, "weekdays"),
    extraTimes: str(fd, "extraTimes"),
    monthDays: str(fd, "monthDays"),
    intervalMinutes: str(fd, "intervalMinutes"),
    endDate: str(fd, "endDate"),
    channel: str(fd, "channel") || "TIMELY",
    link: str(fd, "link"),
    category: str(fd, "category"),
    departmentIds: ids(fd, "departments"),
    roleCodes: ids(fd, "roles").filter((r) => ["SYSTEM_ADMIN", "MANAGER", "EMPLOYEE"].includes(r)),
    allEmployees: fd.get("allEmployees") === "on",
  };
}

export async function sendNotificationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let target = "";
  const res = await run(async () => {
    const a = await admin();
    const input = messageInput(fd);
    if (fd.get("scheduled") === "on") {
      await createSchedule(a, input);
      target = "/management/notifications?ok=notification_scheduled";
    } else {
      await sendNow(a, input);
      target = "/management/notifications/history?ok=notification_sent";
    }
  }, M);
  if (res?.ok && target) redirect(target);
  return res;
}

export async function updateScheduleAction(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const res = await run(async () => {
    const a = await admin();
    await updateSchedule(a, id, messageInput(fd));
  }, M);
  if (res?.ok) redirect("/management/notifications?ok=schedule_updated");
  return res;
}

export async function scheduleStatusAction(id: string, action: "PAUSE" | "RESUME" | "CANCEL" | "DELETE", _: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    await setScheduleStatus(a, id, action);
    return action === "PAUSE" ? "Түр зогсоолоо." : action === "RESUME" ? "Үргэлжлүүллээ." : action === "DELETE" ? "Устгалаа. Илгээсэн түүх хадгалагдана." : "Цуцаллаа.";
  }, M);
}

export async function runScheduleNowAction(id: string, _: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const n = await runScheduleNow(a, id);
    return `${n} хүлээн авагчид одоо илгээхээр дараалалд орлоо. Товлол өөрчлөгдөөгүй.`;
  }, M);
}

// ------------------------------------------------------------------ Notification Center: event rules & devices

export async function saveEventRuleAction(event: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    if (!isRuleEvent(event)) throw new DomainError("Үйл явдал олдсонгүй.");
    const channel = str(fd, "channel");
    const title = str(fd, "title").trim();
    const body = str(fd, "body").trim();
    if (title.length > 120 || body.length > 500) throw new DomainError("Гарчиг 120, текст 500 тэмдэгтээс ихгүй байна.");
    if (/https?:\/\//i.test(title + body)) throw new DomainError("Загварт гадны холбоос оруулахгүй.");
    await saveRule(event, { enabled: fd.get("enabled") === "on", channel: isChannel(channel) ? channel : "TIMELY", title: title || null, body: body || null }, a.id);
    await audit(a.id, "NOTIFICATION_RULE_SAVED", "SETTING", event, { enabled: fd.get("enabled") === "on", channel });
    return "Дүрмийг хадгаллаа.";
  }, M);
}

/** Composer "Өөрийн төхөөрөмж рүү турших": the draft goes ONLY to the admin's own devices. */
export async function composerTestPushAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const cfg = pushConfig();
    if (!cfg.enabled) throw new DomainError(cfg.configured ? "Web Push унтраалттай байна (WEB_PUSH_ENABLED=false)." : "Сервер дээр Web Push тохируулаагүй байна.");
    const devices = await prisma.pushSubscription.count({ where: { employeeId: a.id, isActive: true } });
    if (!devices) throw new DomainError("Танд бүртгэлтэй төхөөрөмж алга. «Бүртгэл → Мэдэгдэл идэвхжүүлэх»-ээр бүртгүүлнэ үү.");
    const title = str(fd, "title").trim().slice(0, 120) || "Туршилт";
    const body = str(fd, "body").trim().slice(0, 500) || "Туршилтын мэдэгдэл";
    await enqueue(prisma, [{ event: "TEST", channel: "WEB_PUSH", employeeId: a.id, source: "TEST", createdById: a.id, dedupeKey: `COMPOSERTEST:${a.id}:${crypto.randomUUID()}`, link: safeAppPath(str(fd, "link")) ?? "/notifications", title, body }]);
    kickDispatcher();
    return `Зөвхөн таны ${devices} төхөөрөмж рүү туршилт илгээгдэж байна.`;
  }, M);
}

export async function adminRevokeDeviceAction(id: string, _: ActionState): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const n = await revokeSubscriptions({ ids: [id] }, "ADMIN_REVOKED");
    if (!n) throw new DomainError("Идэвхтэй төхөөрөмж олдсонгүй.");
    await audit(a.id, "PUSH_DEVICE_REVOKED", "PUSH_SUBSCRIPTION", id, { byAdmin: true });
    return "Төхөөрөмжийг идэвхгүй болголоо.";
  }, M);
}

// ------------------------------------------------------------------ system settings & jobs

export async function saveSystemSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const dates = Array.from(new Set(str(fd, "nonWorkingDates").split(/[\s,;]+/).filter(Boolean)));
    const bad = dates.filter((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d));
    if (bad.length) throw new DomainError(`Огноо буруу: ${bad.slice(0, 3).join(", ")} (ЖЖЖЖ-СС-ӨӨ хэлбэрээр)`);
    await setSetting("employees.requireTimely", fd.get("requireTimely") === "on" ? "true" : "false", a.id);
    await setSetting("attendance.nonWorkingDates", JSON.stringify(dates.sort()), a.id);
    await setSetting("attendance.windowMinutes", clampInt(str(fd, "windowMinutes"), 10, 240, 60), a.id);
    await setSetting("notify.dueSoonHours", clampInt(str(fd, "dueSoonHours"), 1, 168, 24), a.id);
    await setSetting("notify.confirmAbove", clampInt(str(fd, "confirmAbove"), 1, 1000, 20), a.id);
    await audit(a.id, "SETTINGS_CHANGED", "SETTINGS", "system");
    return "Системийн тохиргоог хадгаллаа.";
  }, M);
}

export async function runJobsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const a = await admin();
    const dryRun = str(fd, "mode") !== "run";
    const r = await runJobs({ trigger: "MANUAL", dryRun });
    await audit(a.id, dryRun ? "JOBS_DRY_RUN" : "JOBS_RUN_MANUAL", "JOB_RUN", r.runId, { status: r.status });
    if (r.status === "LOCKED") throw new DomainError("Өөр ажил яг одоо явагдаж байна. Түр хүлээгээд дахин оролдоно уу.");
    return `${dryRun ? "Шалгалт (юу ч илгээгээгүй)" : "Ажиллуулсан"}: ${r.status === "SUCCESS" ? "амжилттай" : r.status === "PARTIAL" ? "зарим алхам алдаатай" : "алдаатай"}. Дэлгэрэнгүйг доорх түүхээс харна уу.`;
  }, M);
}
