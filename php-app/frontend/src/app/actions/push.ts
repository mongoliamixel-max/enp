// Same exports as the old src/app/actions/push.ts (Web Push devices, inbox).
import { api, ApiError, refreshAll } from "@/api/client";

type Result = { ok: boolean; message: string };

async function call(path: string, body: unknown = {}): Promise<Result> {
  try {
    const r = await api("POST", path, body);
    refreshAll();
    return { ok: true, message: r.message ?? "" };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError ? e.message : "Алдаа гарлаа. Дахин оролдоно уу." };
  }
}

export const registerPushAction = (subscription: unknown) => call("/api/push/subscribe", { subscription });
export const unregisterPushAction = (endpoint: string) => call("/api/push/unsubscribe", { endpoint });
export const revokeDeviceAction = (id: string) => call(`/api/push/devices/${encodeURIComponent(id)}/revoke`);
export const sendTestPushAction = () => call("/api/push/test");
export const markReadAction = (id: string) => call(`/api/notifications/${encodeURIComponent(id)}/read`);
export const markAllReadAction = () => call("/api/notifications/read-all");
