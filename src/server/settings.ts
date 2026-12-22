import { prisma } from "@/server/db";

// Admin-editable runtime settings (system_settings). Secrets are NOT stored here:
// the Timely API key lives only in server environment variables.
export const SETTING_DEFAULTS = {
  "org.name": "Mixel",
  // Timely connection state (no secrets)
  "timely.companyName": "",
  "timely.lastApiSuccessAt": "",
  "timely.lastApiErrorAt": "",
  "timely.lastApiError": "",
  "timely.scopes": "", // comma separated, from POST /auth/token
  "timely.lastSyncAt": "", // last SUCCESSFUL employee sync
  // Notifications: explicit administrator activation on top of the env switch
  "timely.notificationsActivated": "false",
  "timely.notifyTestMode": "true",
  "timely.notifyAllowlist": "[]", // JSON employee ids, max NOTIFY_TEST_LIMIT
  "timely.notifyPausedUntil": "",
  "timely.notifyPauseReason": "",
  "timely.quota": "", // JSON NotificationQuota from the last response
  // Employee synchronisation
  "sync.autoEnabled": "false",
  "sync.intervalHours": "24",
  "sync.autoDeactivate": "true",
  "sync.missingThreshold": "2", // consecutive complete syncs without the worker
  // Reminders
  "notify.dueSoonHours": "24",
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
  try {
    const v = JSON.parse(await getSetting("timely.notifyAllowlist"));
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, NOTIFY_TEST_LIMIT) : [];
  } catch {
    return [];
  }
}

export function intSetting(v: string, dflt: number, min: number, max: number) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}
