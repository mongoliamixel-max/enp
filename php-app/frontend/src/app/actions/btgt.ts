// Same exports as the old src/app/actions/btgt.ts (BTGT sales analytics). Read-only towards BTGT.
import { api } from "@/api/client";
import { action } from "@/api/action";
import type { JobProgress } from "@/app/management/sales-analytics/types";

const B = "/api/management/btgt";
export const btgtTestAction = action(`${B}/test`);
export const btgtConnectAction = action(`${B}/connect`);
export const btgtReconnectAction = action(`${B}/reconnect`);
export const btgtDisconnectAction = action(`${B}/disconnect`);
export const btgtSaveSettingsAction = action(`${B}/settings`);
export const btgtStartSyncAction = action(`${B}/sync/start`);
export const btgtCancelSyncAction = action(`${B}/sync/cancel`);
export const btgtRetrySyncAction = action(`${B}/sync/retry`);

export async function btgtJobProgressAction(jobId: string): Promise<JobProgress | null> {
  try {
    return (await api<JobProgress | null>("GET", `${B}/sync/jobs/${encodeURIComponent(jobId)}`)).data;
  } catch {
    return null;
  }
}

export const btgtCreateChannelAction = action(`${B}/channels/create`);
export const btgtRenameChannelAction = action(`${B}/channels/rename`);
export const btgtDeleteChannelAction = action(`${B}/channels/delete`);
export const btgtCreateDepartmentAction = action(`${B}/departments/create`);
export const btgtToggleDepartmentAction = action(`${B}/departments/toggle`);
export const btgtAssignEmployeesAction = action(`${B}/employees/assign`);
export const btgtDeleteEmployeeAssignmentAction = action(`${B}/employees/unassign`);
export const btgtMapEmployeeAction = action(`${B}/employees/map`);
export const btgtAssignCustomersAction = action(`${B}/customers/assign`);
export const btgtDeleteCustomerAssignmentAction = action(`${B}/customers/unassign`);
export const btgtSetBrandAction = action(`${B}/products/brand`);

export async function authorizeLiveExport(from: string, to: string, count: number): Promise<boolean> {
  try {
    return (await api<{ ok: boolean }>("POST", `${B}/live-export/authorize`, { from, to, count })).data.ok === true;
  } catch {
    return false;
  }
}
