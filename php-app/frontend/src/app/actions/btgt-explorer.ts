// Same exports as the old src/app/actions/btgt-explorer.ts (read-only feasibility study).
import { api, ApiError } from "@/api/client";
import type { StudyResult } from "@/lib/btgt-feasibility";

export type PreviewModule = "shipments" | "customer-orders" | "shipment-orders" | "invoice";
export type PreviewResult =
  | {
      ok: true;
      module: PreviewModule;
      columns: string[];
      rows: (string | null)[][];
      drill: ({ module: PreviewModule; path: string } | null)[];
      meta: [string, string][];
      warnings: string[];
      total: number;
      truncated: boolean;
      durationMs: number;
      httpStatus: number | null;
      source: string;
      requests: number;
      dbImport: false;
      at: string;
    }
  | { ok: false; message: string };

const msg = (e: unknown) => (e instanceof ApiError ? e.message : "BTGT-ээс уншиж чадсангүй. Холболтоо шалгана уу.");

export async function btgtStudyAction(): Promise<{ ok: true; result: StudyResult } | { ok: false; message: string }> {
  try {
    return { ok: true, result: (await api<StudyResult>("POST", "/api/management/btgt/explorer/study", {})).data };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function btgtPreviewAction(input: { module: PreviewModule; from?: string; to?: string; path?: string }): Promise<PreviewResult> {
  try {
    return (await api<PreviewResult>("POST", "/api/management/btgt/explorer/preview", input)).data;
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
