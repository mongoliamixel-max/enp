// Health and status figures for the management screens (no secrets, no personal data).
import { prisma } from "@/server/db";
import { timelyEnv } from "@/server/env";
import { getSettings } from "@/server/settings";
import { grantedScopes, isMock, notificationsLive, REQUIRED_SCOPES } from "@/server/timely/service";

export type Alert = { level: "warning" | "error"; text: string; href?: string };

export async function systemHealth(now = new Date()) {
  const s = await getSettings();
  const env = timelyEnv();
  const [lastRun, lastOkRun, live, scopes] = await Promise.all([
    prisma.jobRun.findFirst({ where: { job: "SCHEDULER", dryRun: false, status: { not: "LOCKED" } }, orderBy: { startedAt: "desc" } }),
    prisma.jobRun.findFirst({ where: { job: "SCHEDULER", dryRun: false, status: "SUCCESS" }, orderBy: { startedAt: "desc" } }),
    notificationsLive(),
    grantedScopes(),
  ]);
  const missingScopes = isMock() ? [] : REQUIRED_SCOPES.filter((x) => !scopes.includes(x));
  const pausedUntil = s["timely.notifyPausedUntil"] && new Date(s["timely.notifyPausedUntil"]) > now ? s["timely.notifyPausedUntil"] : "";
  const cronAgeMin = lastRun ? Math.round((now.getTime() - lastRun.startedAt.getTime()) / 60_000) : null;
  let quota: { sends?: { limit: number; remaining: number }; broadcasts?: { limit: number; remaining: number }; resetsAt?: string; at?: string } | null = null;
  try {
    quota = s["timely.quota"] ? JSON.parse(s["timely.quota"]) : null;
  } catch {
    quota = null;
  }

  const alerts: Alert[] = [];
  if (isMock()) alerts.push({ level: "warning", text: "Timely API түлхүүр тохируулаагүй тул туршилтын (MOCK) горимд ажиллаж байна.", href: "/management/timely" });
  if (!isMock() && !s["timely.scopesCheckedAt"]) alerts.push({ level: "warning", text: "Timely холболтыг одоогоор шалгаагүй байна.", href: "/management/timely" });
  if (missingScopes.length && s["timely.scopesCheckedAt"]) alerts.push({ level: "warning", text: `Timely түлхүүрт дутуу эрх: ${missingScopes.join(", ")}.`, href: "/management/timely" });
  if (pausedUntil && s["timely.notifyPauseReason"] === "QUOTA") alerts.push({ level: "error", text: "Timely-н өдрийн мэдэгдлийн квот дууссан. Шинэчлэгдэх хүртэл илгээхгүй.", href: "/management/timely" });
  if (pausedUntil && s["timely.notifyPauseReason"] === "AUTH") alerts.push({ level: "error", text: "Timely нэвтрэлт/эрхийн алдааны улмаас мэдэгдлийн дараалал зогссон.", href: "/management/timely" });
  if (cronAgeMin === null) alerts.push({ level: "warning", text: "Товлосон ажил (cron) одоогоор нэг ч удаа ажиллаагүй.", href: "/management/settings" });
  else if (cronAgeMin > 30) alerts.push({ level: "warning", text: `Товлосон ажил (cron) сүүлд ${cronAgeMin} минутын өмнө ажилласан.`, href: "/management/settings" });

  return {
    mode: isMock() ? ("mock" as const) : ("live" as const),
    env,
    live,
    testMode: s["timely.notifyTestMode"] !== "false",
    scopes,
    missingScopes,
    pausedUntil,
    pauseReason: s["timely.notifyPauseReason"],
    quota,
    lastRun,
    lastOkRun,
    cronAgeMin,
    settings: s,
    alerts,
  };
}
