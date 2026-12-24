// Same exports as the old src/app/actions/admin.ts, backed by the PHP API.
import type { ActionState } from "@/lib/action-state";
import { api, ApiError, refreshAll } from "@/api/client";
import { action, callAction, formToJson } from "@/api/action";
import type { SyncPreview } from "@/app/management/timely/types";

const M = "/api/management";
const id = (v: string) => encodeURIComponent(v);
const withFd = (path: string) => (_: ActionState, fd?: FormData) => callAction(path, formToJson(fd));

// ---- Timely
export const testConnectionAction = withFd(`${M}/timely/test`);
export const syncEmployeesAction = withFd(`${M}/timely/sync`);
export type SyncPreviewState = { ok: boolean; message: string; preview?: SyncPreview; at?: number } | null;
export async function previewSyncAction(_: SyncPreviewState): Promise<SyncPreviewState> {
  try {
    const r = await api<{ preview: SyncPreview }>("POST", `${M}/timely/sync-preview`, {});
    return { ok: true, message: r.message ?? "", preview: r.data.preview, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError ? e.message : "Алдаа гарлаа. Дахин оролдоно уу.", at: Date.now() };
  }
}
export const attendanceSummaryAction = withFd(`${M}/timely/attendance-summary`);
export const checkAttendanceAction = withFd(`${M}/timely/check-attendance`);
export const saveSyncSettingsAction = withFd(`${M}/timely/sync-settings`);
export const activateNotificationsAction = withFd(`${M}/timely/notifications/activate`);
export const deactivateNotificationsAction = withFd(`${M}/timely/notifications/deactivate`);
export const setTestModeAction = withFd(`${M}/timely/test-mode`);
export const setAllowlistAction = withFd(`${M}/timely/allowlist`);
export const sendTestNotificationAction = withFd(`${M}/timely/test-notification`);
export const retryNotificationAction = (nid: string, _: ActionState) => callAction(`${M}/notifications/outbox/${id(nid)}/retry`, {});
export const retryBatchAction = (batchId: string, _: ActionState) => callAction(`${M}/notifications/batches/${id(batchId)}/retry`, {});
export const resumeQueueAction = withFd(`${M}/notifications/resume-queue`);
export const saveAutomationRuleAction = (key: string, _: ActionState, fd: FormData) => callAction(`${M}/automation/${id(key)}`, formToJson(fd));
export const previewAutomationAction = (key: string, _: ActionState, fd: FormData) => callAction(`${M}/automation/${id(key)}/preview`, formToJson(fd), { refresh: false });

// ---- employees
export type CodeState = { ok: boolean; message: string; code?: string; expiresAt?: string } | null;
export async function issueCodeAction(employeeId: string, _: CodeState): Promise<CodeState> {
  try {
    const r = await api<{ code: string; expiresAt: string }>("POST", `${M}/employees/${id(employeeId)}/code`, {});
    refreshAll();
    return { ok: true, message: r.message ?? "", code: r.data.code, expiresAt: r.data.expiresAt };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError ? e.message : "Алдаа гарлаа. Дахин оролдоно уу." };
  }
}
const emp = (verb: string) => (employeeId: string, _: ActionState, fd?: FormData) => callAction(`${M}/employees/${id(employeeId)}/${verb}`, formToJson(fd));
export const setRolesAction = emp("roles");
export const setScopeAction = emp("scope");
export const setManagerAction = emp("manager");
export const setFlagsAction = emp("flags");
export const deactivateAction = emp("deactivate");
export const reactivateAction = (employeeId: string, _: ActionState) => callAction(`${M}/employees/${id(employeeId)}/reactivate`, {});
export const createEmployeeAction = action(`${M}/employees`);
export const createDepartmentAction = action(`${M}/departments`);

// ---- notification center
export const sendNotificationAction = action(`${M}/notifications/send`);
export const updateScheduleAction = (sid: string, _: ActionState, fd: FormData) => callAction(`${M}/notifications/schedules/${id(sid)}`, formToJson(fd));
export const scheduleStatusAction = (sid: string, act: "PAUSE" | "RESUME" | "CANCEL" | "DELETE", _: ActionState) =>
  callAction(`${M}/notifications/schedules/${id(sid)}/status`, { action: act });
export const runScheduleNowAction = (sid: string, _: ActionState) => callAction(`${M}/notifications/schedules/${id(sid)}/run`, {});
export const saveEventRuleAction = (event: string, _: ActionState, fd: FormData) => callAction(`${M}/notifications/rules/${id(event)}`, formToJson(fd));
export const composerTestPushAction = action(`${M}/notifications/test-push`);
export const adminRevokeDeviceAction = (did: string, _: ActionState) => callAction(`${M}/notifications/devices/${id(did)}/revoke`, {});

// ---- system
export const saveSystemSettingsAction = action(`${M}/settings`);
export const runJobsAction = action(`${M}/jobs/run`);

// ---- attendance compliance (PHP version only)
export const saveComplianceScheduleAction = action(`${M}/compliance/schedules`);
export const toggleComplianceScheduleAction = (sid: string, _: ActionState) => callAction(`${M}/compliance/schedules/${id(sid)}/toggle`, {});
export const assignComplianceAction = action(`${M}/compliance/assign`);
export const saveComplianceSettingsAction = action(`${M}/compliance/settings`);
export type CompliancePreviewRow = { rule: string; status: string; detail: string | null; employeeId: string; employee: string; workDate: string };
export type CompliancePreviewState = { ok: boolean; message: string; rows?: CompliancePreviewRow[]; warning?: string | null; at?: number } | null;
export async function previewComplianceAction(_: CompliancePreviewState, fd: FormData): Promise<CompliancePreviewState> {
  try {
    const r = await api<{ preview: CompliancePreviewRow[]; warning: string | null }>("POST", `${M}/compliance/preview`, formToJson(fd));
    return { ok: true, message: r.message ?? "", rows: r.data.preview, warning: r.data.warning, at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError ? e.message : "Алдаа гарлаа. Дахин оролдоно уу.", at: Date.now() };
  }
}
