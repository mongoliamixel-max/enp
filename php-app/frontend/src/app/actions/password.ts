// Same exports as the old src/app/actions/password.ts (admin password reset).
import type { ActionState } from "@/lib/action-state";
import { callAction, formToJson } from "@/api/action";

export const resetPasswordAction = (employeeId: string, _: ActionState, fd: FormData) =>
  callAction(`/api/management/employees/${encodeURIComponent(employeeId)}/reset-password`, formToJson(fd));
export const adminResetRightAction = (employeeId: string, value: boolean, _: ActionState) =>
  callAction(`/api/management/employees/${encodeURIComponent(employeeId)}/admin-reset-right`, { value });
