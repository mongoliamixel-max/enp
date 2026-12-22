import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { DomainError } from "@/server/tasks";
import { AccessError } from "@/server/access";

/** Run a mutation and turn known errors into a friendly Mongolian message (never raw errors). */
export async function run(fn: () => Promise<string | void>, revalidate: string[] = ["/", "/tasks", "/requests"]): Promise<ActionState> {
  try {
    const message = await fn();
    for (const p of revalidate) revalidatePath(p, p === "/" ? "layout" : "page");
    return { ok: true, message: message || "Хадгаллаа.", at: Date.now() };
  } catch (e) {
    unstable_rethrow(e); // let redirect()/notFound() through
    if (e instanceof DomainError || e instanceof AccessError) return { ok: false, message: e.message, at: Date.now() };
    console.error("[action]", e instanceof Error ? e.message : e);
    return { ok: false, message: "Алдаа гарлаа. Дахин оролдоно уу.", at: Date.now() };
  }
}

export const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
};
