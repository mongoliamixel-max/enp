import { prisma } from "@/server/db";

// Admin-editable runtime settings (system_settings). Changes take effect on the
// next request / cron run — no rebuild or redeploy. Secrets are NOT stored here:
// the Timely API key lives only in server environment variables.
export const SETTING_DEFAULTS = {
  "org.name": "Mixel",
  // Timely connection state (no secrets)
  "timely.companyName": "",
  "timely.lastApiSuccessAt": "",
  "timely.lastApiErrorAt": "",
  "timely.lastApiError": "",
  "timely.scopes": "", // comma separated, from POST /auth/token
  "timely.scopesCheckedAt": "",
  "timely.checkedKeyHash": "",
  "timely.lastSyncAt": "", // last SUCCESSFUL employee sync
  "timely.lastAttendanceAt": "", // last SUCCESSFUL attendance read
  "timely.attendanceCheck": "", // JSON result of the last "Ирцийн мэдээлэл шалгах"
  // Notifications: explicit administrator activation on top of the env switch
  "timely.notificationsActivated": "false",
  "timely.notifyTestMode": "true",
  "timely.notifyAllowlist": "[]", // JSON employee ids, max NOTIFY_TEST_LIMIT
  "timely.notifyPausedUntil": "",
  "timely.notifyPauseReason": "",
  "timely.quota": "", // JSON NotificationQuota from the last response
  // Employee synchronisation
  "sync.autoEnabled": "false",
  "sync.intervalMinutes": "15",
  "sync.autoDeactivate": "true",
  "sync.missingThreshold": "2", // consecutive complete syncs without the worker
  // Who may be selected for work / notifications
  "employees.requireTimely": "true", // only Timely-linked employees are assignable
  // Attendance reminders
  "attendance.nonWorkingDates": "[]", // JSON ["2026-12-29", ...] public holidays etc.
  "attendance.windowMinutes": "60", // a stage is not sent later than this after its time
  // Reminders about task deadlines
  "notify.dueSoonHours": "24",
  // Manual notifications: typed confirmation above this many recipients
  "notify.confirmAbove": "20",
  // Event notification rules: JSON { EVENT: { enabled, channel, title?, body? } }.
  // Missing events use the defaults (enabled, Timely only = previous behaviour).
  "notify.eventRules": "{}",
  // BTGT GPS sales sync (credentials are env-only, never here)
  "btgt.autoEnabled": "true",
  "btgt.intervalMinutes": "60", // how often an automatic incremental job is created
  "btgt.overlapDays": "2", // incremental jobs re-read this many recent days
  "btgt.classificationMode": "AUTO", // AUTO | CUSTOMER | REPRESENTATIVE (default report mode)
} as const;

export const NOTIFY_TEST_LIMIT = 5;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
export type Settings = Record<SettingKey, string>;

export async function getSettings(): Promise<Settings> {
  const rows = await prisma.systemSetting.findMany();
  const out = { ...SETTING_DEFAULTS } as Settings;
  for (const r of rows) if (r.key in out) out[r.key as SettingKey] = r.value;
  return out;
}

export async function getSetting(key: SettingKey): Promise<string> {
  const r = await prisma.systemSetting.findUnique({ where: { key } });
  return r?.value ?? SETTING_DEFAULTS[key];
}

export async function setSetting(key: SettingKey, value: string, actorId: string | null = null) {
  await prisma.systemSetting.upsert({
    where: { key },
    create: { key, value, updatedById: actorId },
    update: { value, updatedById: actorId },
  });
}

export async function getAllowlist(): Promise<string[]> {
  return jsonList(await getSetting("timely.notifyAllowlist")).slice(0, NOTIFY_TEST_LIMIT);
}

export function intSetting(v: string, dflt: number, min: number, max: number) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

/** A JSON array of strings, or [] for anything else. */
export function jsonList(v: string | null | undefined): string[] {
  if (!v) return [];
  try {
    const x = JSON.parse(v);
    return Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : [];
  } catch {
    return [];
  }
}
