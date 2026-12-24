// Standard Web Push (Push API + VAPID) delivery for the in-app notification
// architecture. Timely and Web Push are separate providers: a WEB_PUSH row in
// the notifications outbox is delivered here, a TIMELY row by outbox.ts.
//
// Security:
//   * subscriptions are always bound to the SIGNED-IN employee and session on
//     the server — an employee id from the browser is never trusted;
//   * endpoints must be HTTPS URLs of known browser push services (SSRF guard),
//     checked when registering AND before every send;
//   * endpoints and keys are never shown in the admin UI or logged;
//   * the VAPID private key stays in server environment variables.
// A 2xx answer means the push service ACCEPTED the message — not that the
// phone displayed it or the employee read it.
import crypto from "crypto";
import webpush from "web-push";
import { prisma } from "@/server/db";
import { logIntegration } from "@/server/integration-log";
import { appConfig } from "@/server/env";

export const PUSH_MAX_ATTEMPTS = 4;
const BACKOFF_MS = [60_000, 5 * 60_000, 20 * 60_000];
const LOCK_MS = 2 * 60_000;
export const MAX_DEVICES_PER_EMPLOYEE = 10;

const bool = (v: string | undefined) => v === "true";

export function pushConfig() {
  const publicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "").trim();
  const configured = Boolean(publicKey && privateKey && /^(mailto:|https:\/\/)/.test(subject));
  return { enabled: bool(process.env.WEB_PUSH_ENABLED) && configured, configured, publicKey, privateKey, subject };
}

/** Browser push services (Chrome/Edge/Android: FCM, Firefox: Mozilla, Safari/iOS: Apple, Windows: WNS). */
const PUSH_HOSTS: RegExp[] = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  return PUSH_HOSTS.some((r) => r.test(u.hostname.toLowerCase()));
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export type SubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

/** Validate a PushSubscription.toJSON() from the browser. Returns an error message or the clean value. */
export function validateSubscription(raw: unknown): { ok: true; value: SubscriptionInput } | { ok: false; message: string } {
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = typeof r?.endpoint === "string" ? r.endpoint.trim() : "";
  const p256dh = typeof r?.keys?.p256dh === "string" ? r.keys.p256dh.trim() : "";
  const auth = typeof r?.keys?.auth === "string" ? r.keys.auth.trim() : "";
  if (!endpoint || endpoint.length > 2000 || !isAllowedPushEndpoint(endpoint)) return { ok: false, message: "Төхөөрөмжийн мэдэгдлийн хаяг зөвшөөрөгдөөгүй байна." };
  if (!B64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 120) return { ok: false, message: "Төхөөрөмжийн түлхүүр буруу байна." };
  if (!B64URL.test(auth) || auth.length < 16 || auth.length > 40) return { ok: false, message: "Төхөөрөмжийн түлхүүр буруу байна." };
  return { ok: true, value: { endpoint, keys: { p256dh, auth } } };
}

export const endpointHash = (endpoint: string) => crypto.createHash("sha256").update(endpoint).digest("hex");

/** Short human label from the user agent (no fingerprinting beyond what the admin needs). */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? "";
  const os = /iPhone|iPad/.test(s) ? "iPhone/iPad" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows" : /Mac OS X/.test(s) ? "Mac" : /Linux/.test(s) ? "Linux" : "Төхөөрөмж";
  const br = /Edg\//.test(s) ? "Edge" : /SamsungBrowser/.test(s) ? "Samsung Internet" : /Firefox\//.test(s) ? "Firefox" : /CriOS|Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : "Хөтөч";
  return `${os} · ${br}`;
}

/**
 * Register (or re-assign) the current browser's subscription to the signed-in
 * employee and session. The same endpoint previously used by another account
 * on this browser now belongs ONLY to the current one.
 */
export async function registerSubscription(employeeId: string, sessionId: string | null, input: SubscriptionInput, meta: { userAgent?: string | null; origin?: string | null } = {}, now = new Date()) {
  const hash = endpointHash(input.endpoint);
  const data = {
    employeeId,
    sessionId,
    endpoint: input.endpoint,
    p256dh: input.keys.p256dh,
    auth: input.keys.auth,
    deviceLabel: deviceLabel(meta.userAgent),
    userAgent: meta.userAgent?.slice(0, 250) ?? null,
    origin: meta.origin?.slice(0, 250) ?? appConfig().appUrl,
    isActive: true,
    revokedAt: null,
    revokeReason: null,
    failureCount: 0,
    lastSeenAt: now,
  };
  const existing = await prisma.pushSubscription.findUnique({ where: { endpointHash: hash }, select: { id: true, employeeId: true } });
  const row = existing
    ? await prisma.pushSubscription.update({ where: { id: existing.id }, data })
    : await prisma.pushSubscription.create({ data: { ...data, endpointHash: hash } });
  // Keep at most MAX_DEVICES_PER_EMPLOYEE active devices (oldest are deactivated).
  const active = await prisma.pushSubscription.findMany({ where: { employeeId, isActive: true }, orderBy: { lastSeenAt: "desc" }, select: { id: true } });
  const extra = active.slice(MAX_DEVICES_PER_EMPLOYEE).map((s) => s.id);
  if (extra.length) await prisma.pushSubscription.updateMany({ where: { id: { in: extra } }, data: { isActive: false, revokedAt: now, revokeReason: "LIMIT" } });
  return { id: row.id, reassigned: Boolean(existing && existing.employeeId !== employeeId) };
}

export async function revokeSubscriptions(where: { employeeId?: string; sessionIds?: string[]; ids?: string[]; endpointHash?: string }, reason: string, now = new Date()) {
  const filter: Record<string, unknown> = { isActive: true };
  if (where.employeeId) filter.employeeId = where.employeeId;
  if (where.sessionIds) filter.sessionId = { in: where.sessionIds };
  if (where.ids) filter.id = { in: where.ids };
  if (where.endpointHash) filter.endpointHash = where.endpointHash;
  if (!where.employeeId && !where.sessionIds && !where.ids && !where.endpointHash) return 0;
  const r = await prisma.pushSubscription.updateMany({ where: filter, data: { isActive: false, revokedAt: now, revokeReason: reason.slice(0, 120) } });
  return r.count;
}

// ------------------------------------------------------------------ sending

export type PushMessage = { id: string; title: string; body: string; url: string; tag: string };
export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** statusCode = HTTP status from the push service (null for a network error). */
export type PushSendResult = { ok: boolean; statusCode: number | null };
export type PushSender = (target: PushTarget, payload: string) => Promise<PushSendResult>;

const defaultSender: PushSender = async (target, payload) => {
  const cfg = pushConfig();
  try {
    const r = await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      payload,
      { vapidDetails: { subject: cfg.subject, publicKey: cfg.publicKey, privateKey: cfg.privateKey }, TTL: 24 * 3600, urgency: "normal", timeout: 10_000 },
    );
    return { ok: r.statusCode >= 200 && r.statusCode < 300, statusCode: r.statusCode };
  } catch (e) {
    const status = (e as { statusCode?: unknown })?.statusCode;
    return { ok: false, statusCode: typeof status === "number" ? status : null };
  }
};

let sender: PushSender = defaultSender;
/** Tests replace the provider; production uses the web-push package. */
export function setPushSender(s: PushSender | null) {
  sender = s ?? defaultSender;
}

/** Lock-screen text: short; details are shown only inside the app. */
export function pushPayload(m: PushMessage): string {
  const body = m.body.length > 160 ? `${m.body.slice(0, 157)}…` : m.body;
  return JSON.stringify({ v: 1, id: m.id, title: m.title.slice(0, 80), body, url: m.url, tag: m.tag });
}

export type PushReport = { sent: number; skipped: number; failed: number; requeued: number; revoked: number };

/** Deliver due WEB_PUSH rows. Called by dispatchNotifications() under its database lock. */
export async function dispatchWebPush(now = new Date()): Promise<PushReport> {
  const report: PushReport = { sent: 0, skipped: 0, failed: 0, requeued: 0, revoked: 0 };
  await prisma.notification.updateMany({ where: { channel: "WEB_PUSH", status: "SENDING", lockedUntil: { lt: now } }, data: { status: "QUEUED", lockedUntil: null } });
  const due = await prisma.notification.findMany({
    where: { channel: "WEB_PUSH", status: "QUEUED", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    include: { employee: { select: { isActive: true, employmentStatus: true, notificationsEnabled: true } } },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  if (!due.length) return report;
  const cfg = pushConfig();
  const done = (id: string, status: string, note: string, extra: Record<string, unknown> = {}) =>
    prisma.notification.update({ where: { id }, data: { status, statusNote: note, nextAttemptAt: null, lockedUntil: null, ...extra } });

  for (const n of due) {
    const e = n.employee;
    if (!e.isActive || e.employmentStatus !== "ACTIVE") {
      await done(n.id, "CANCELLED", "Ажилтны хандалт хаагдсан тул цуцалсан");
      report.skipped++;
      continue;
    }
    if (!e.notificationsEnabled && n.source !== "TEST") {
      await done(n.id, "SKIPPED", "Ажилтанд мэдэгдэл илгээхгүй гэж тохируулсан");
      report.skipped++;
      continue;
    }
    if (!cfg.enabled) {
      await done(n.id, "SKIPPED", cfg.configured ? "Web Push унтраалттай (WEB_PUSH_ENABLED=false)" : "Web Push тохируулаагүй (VAPID түлхүүр)");
      report.skipped++;
      continue;
    }
    const subs = await prisma.pushSubscription.findMany({ where: { employeeId: n.employeeId, isActive: true }, select: { id: true, endpoint: true, p256dh: true, auth: true } });
    if (!subs.length) {
      await done(n.id, "SKIPPED", "Идэвхтэй төхөөрөмж бүртгэлгүй (NO_SUBSCRIPTION)", { deviceCount: 0, acceptedCount: 0 });
      report.skipped++;
      continue;
    }
    await prisma.notification.update({ where: { id: n.id }, data: { status: "SENDING", lockedUntil: new Date(now.getTime() + LOCK_MS), attempts: { increment: 1 } } });
    const attempts = n.attempts + 1;
    const payload = pushPayload({ id: n.inboxId ?? n.id, title: n.title, body: n.body, url: n.inboxId ? `/n/${n.inboxId}` : "/notifications", tag: n.inboxId ?? n.id });
    let accepted = 0;
    let transient = 0;
    let lastStatus: number | null = null;
    for (const s of subs) {
      if (!isAllowedPushEndpoint(s.endpoint)) {
        await revokeSubscriptions({ ids: [s.id] }, "ENDPOINT_NOT_ALLOWED", now);
        report.revoked++;
        continue;
      }
      const r = await sender({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload);
      lastStatus = r.statusCode;
      if (r.ok) {
        accepted++;
        await prisma.pushSubscription.update({ where: { id: s.id }, data: { lastSuccessAt: now, failureCount: 0 } });
      } else if (r.statusCode === 404 || r.statusCode === 410) {
        // The browser unsubscribed or the subscription expired.
        await revokeSubscriptions({ ids: [s.id] }, `EXPIRED_${r.statusCode}`, now);
        report.revoked++;
      } else if (r.statusCode === null || r.statusCode === 429 || r.statusCode >= 500) {
        transient++;
        await prisma.pushSubscription.update({ where: { id: s.id }, data: { failureCount: { increment: 1 } } });
      } else {
        // 400/401/403/413: permanent for this device (bad keys, VAPID mismatch, too large).
        await prisma.pushSubscription.update({ where: { id: s.id }, data: { failureCount: { increment: 1 } } });
      }
    }
    if (accepted > 0) {
      await done(n.id, "SENT", `Push үйлчилгээ хүлээн авсан: ${accepted}/${subs.length} төхөөрөмж (утсанд харагдсан эсэх тодорхойгүй)`, { sentAt: now, httpStatus: 201, deviceCount: subs.length, acceptedCount: accepted, retryable: false });
      report.sent++;
    } else if (transient > 0 && attempts < PUSH_MAX_ATTEMPTS) {
      await prisma.notification.update({
        where: { id: n.id },
        data: { status: "QUEUED", lockedUntil: null, httpStatus: lastStatus, deviceCount: subs.length, acceptedCount: 0, nextAttemptAt: new Date(now.getTime() + BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]), statusNote: "Push үйлчилгээ түр алдаа өгсөн, дахин оролдоно" },
      });
      report.requeued++;
    } else {
      await done(n.id, "FAILED", transient ? `Push үйлчилгээ ${PUSH_MAX_ATTEMPTS} удаа алдаа өгсөн` : "Төхөөрөмж бүр татгалзсан эсвэл хүчингүй болсон", { httpStatus: lastStatus, deviceCount: subs.length, acceptedCount: 0, retryable: transient > 0 });
      report.failed++;
    }
  }
  if (report.failed || report.revoked) {
    await logIntegration({ integration: "WEB_PUSH", operation: "dispatch", level: report.failed ? "WARN" : "INFO", message: `Web Push: ${report.sent} илгээсэн, ${report.failed} амжилтгүй, ${report.revoked} төхөөрөмж хүчингүй болсон` });
  }
  return report;
}
