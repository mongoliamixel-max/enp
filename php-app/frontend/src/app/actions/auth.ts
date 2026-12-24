// Same exports as the old src/app/actions/auth.ts, backed by the PHP API.
import type { ActionState } from "@/lib/action-state";
import { api, ApiError } from "@/api/client";
import { action, formToJson } from "@/api/action";

export type ActivationState =
  | null
  | { step: 1; error?: string }
  | { step: 2; code: string; firstName: string; suggestedLogin: string; phoneLogin: boolean; reset: boolean; error?: string };

type Step2 = Extract<ActivationState, { step: 2 }>;
const GENERIC = "Алдаа гарлаа. Дахин оролдоно уу.";

/** Full page load after sign-in so the whole app starts with the new session. */
function go(to: string) {
  window.location.assign(to);
}

export async function loginAction(_: ActivationState, fd: FormData): Promise<ActivationState> {
  try {
    const r = await api<Step2 | { next: string }>("POST", "/api/auth/login", formToJson(fd), { noAuthRedirect: true });
    if ("step" in r.data) return r.data;
    go(r.data.next || "/");
    return { step: 1 };
  } catch (e) {
    return { step: 1, error: e instanceof ApiError ? e.message : GENERIC };
  }
}

export async function activationAction(prev: ActivationState, fd: FormData): Promise<ActivationState> {
  try {
    const r = await api<Step2 | { next: string }>("POST", "/api/auth/activate", formToJson(fd), { noAuthRedirect: true });
    if ("step" in r.data) return r.data;
    go(r.data.next || "/?ok=activated");
    return prev;
  } catch (e) {
    const message = e instanceof ApiError ? e.message : GENERIC;
    const step = e instanceof ApiError ? e.body.step : 1;
    if (step === 2 && prev && prev.step === 2) return { ...prev, error: message };
    return { step: 1, error: message };
  }
}

export async function logoutAction(): Promise<void> {
  try {
    await api("POST", "/api/auth/logout", {}, { noAuthRedirect: true });
  } catch {
    // already signed out
  }
  go("/login?bye=1"); // the login page then clears client-side caches/storage
}

export const changePasswordAction: (s: ActionState, fd?: FormData) => Promise<ActionState> = action("/api/account/password");
