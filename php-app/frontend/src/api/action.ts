// Adapter that gives PHP endpoints the exact signature of the old Server
// Actions: (prevState, FormData) => Promise<ActionState>. Existing forms
// (useActionState, <ActionForm>) therefore work unchanged.
import type { ActionState } from "@/lib/action-state";
import { api, ApiError, refreshAll } from "./client";
import { navigate } from "@/shims/next-navigation";

/** FormData → JSON. Repeated keys become arrays; checkboxes become "on". */
export function formToJson(fd: FormData | undefined | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fd) return out;
  for (const key of new Set(fd.keys())) {
    if (key.startsWith("$ACTION")) continue;
    const all = fd.getAll(key).filter((v): v is string => typeof v === "string");
    out[key] = all.length > 1 ? all : (all[0] ?? "");
  }
  return out;
}

type Opts = { method?: string; extra?: Record<string, unknown>; refresh?: boolean };

/** Call an endpoint and turn the result into ActionState; follow `data.redirect`. */
export async function callAction(path: string, body: Record<string, unknown>, opts: Opts = {}): Promise<ActionState> {
  try {
    const r = await api<{ redirect?: string } | null>(opts.method ?? "POST", path, { ...body, ...opts.extra });
    if (opts.refresh !== false) refreshAll();
    const to = r.data && typeof r.data === "object" ? r.data.redirect : undefined;
    if (to) navigate(to);
    return { ok: true, message: r.message || "Хадгаллаа.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError ? e.message : "Алдаа гарлаа. Дахин оролдоно уу.", at: Date.now() };
  }
}

/** Build a Server-Action-compatible function for a fixed endpoint. */
export function action(path: string, opts: Opts = {}) {
  return (_state: ActionState, fd?: FormData) => callAction(path, formToJson(fd), opts);
}
