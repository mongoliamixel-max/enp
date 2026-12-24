"use server";
// Employee Web Push & inbox actions. The employee and session always come from
// the server-side session — never from data sent by the browser.
import crypto from "crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { currentSessionId, getUser } from "@/server/auth";
import { rateLimit } from "@/server/rate-limit";
import { enqueue, kickDispatcher } from "@/server/notifications/outbox";
import { endpointHash, pushConfig, registerSubscription, revokeSubscriptions, validateSubscription } from "@/server/push/webpush";

type Result = { ok: boolean; message: string };
const DENIED: Result = { ok: false, message: "Нэвтэрсэн байх шаардлагатай." };

export async function registerPushAction(subscription: unknown): Promise<Result> {
  const user = await getUser();
  if (!user) return DENIED;
  if (!rateLimit(`push-reg:${user.id}`, 10, 10 * 60_000)) return { ok: false, message: "Хэт олон оролдлого. Түр хүлээнэ үү." };
  if (!pushConfig().configured) return { ok: false, message: "Сервер дээр Web Push тохируулаагүй байна. Админд хандана уу." };
  const v = validateSubscription(subscription);
  if (!v.ok) return { ok: false, message: v.message };
  const h = await headers();
  const r = await registerSubscription(user.id, await currentSessionId(), v.value, { userAgent: h.get("user-agent"), origin: h.get("origin") });
  await audit(user.id, "PUSH_SUBSCRIBED", "PUSH_SUBSCRIPTION", r.id, { reassigned: r.reassigned });
  revalidatePath("/account");
  return { ok: true, message: "Энэ төхөөрөмж дээр мэдэгдэл идэвхжлээ." };
}

/** "Disable on this device": the browser sends its endpoint; only the signed-in employee's own row is touched. */
export async function unregisterPushAction(endpoint: string): Promise<Result> {
  const user = await getUser();
  if (!user) return DENIED;
  if (typeof endpoint !== "string" || endpoint.length > 2000) return { ok: false, message: "Буруу хүсэлт." };
  const hash = endpointHash(endpoint);
  const own = await prisma.pushSubscription.findFirst({ where: { endpointHash: hash, employeeId: user.id }, select: { id: true } });
  if (own) {
    await revokeSubscriptions({ ids: [own.id] }, "USER_DISABLED");
    await audit(user.id, "PUSH_UNSUBSCRIBED", "PUSH_SUBSCRIPTION", own.id);
  }
  revalidatePath("/account");
  return { ok: true, message: "Энэ төхөөрөмж дээр мэдэгдэл унтарлаа." };
}

export async function revokeDeviceAction(id: string): Promise<Result> {
  const user = await getUser();
  if (!user) return DENIED;
  const own = await prisma.pushSubscription.findFirst({ where: { id: String(id), employeeId: user.id }, select: { id: true } });
  if (!own) return { ok: false, message: "Төхөөрөмж олдсонгүй." };
  await revokeSubscriptions({ ids: [own.id] }, "USER_REVOKED");
  await audit(user.id, "PUSH_DEVICE_REVOKED", "PUSH_SUBSCRIPTION", own.id);
  revalidatePath("/account");
  return { ok: true, message: "Төхөөрөмжийг хаслаа." };
}

/** Test notification to the signed-in employee's OWN devices only. */
export async function sendTestPushAction(): Promise<Result> {
  const user = await getUser();
  if (!user) return DENIED;
  if (!rateLimit(`push-test:${user.id}`, 3, 60_000)) return { ok: false, message: "Минутад 3-аас олон туршилт илгээхгүй." };
  const cfg = pushConfig();
  if (!cfg.enabled) return { ok: false, message: cfg.configured ? "Web Push одоогоор унтраалттай байна (WEB_PUSH_ENABLED=false)." : "Сервер дээр Web Push тохируулаагүй байна." };
  const devices = await prisma.pushSubscription.count({ where: { employeeId: user.id, isActive: true } });
  if (!devices) return { ok: false, message: "Танд мэдэгдэл идэвхжүүлсэн төхөөрөмж алга. Эхлээд «Мэдэгдэл идэвхжүүлэх» дарна уу." };
  await enqueue(prisma, [{
    event: "TEST", channel: "WEB_PUSH", employeeId: user.id, source: "TEST", createdById: user.id,
    dedupeKey: `PUSHTEST:${user.id}:${crypto.randomUUID()}`, link: "/notifications",
    title: "Mixel туршилтын мэдэгдэл", body: "Мэдэгдэл амжилттай ирлээ. Дарахад Мэдэгдлийн жагсаалт нээгдэнэ.",
  }]);
  kickDispatcher();
  return { ok: true, message: `Туршилтын мэдэгдэл ${devices} төхөөрөмж рүү илгээгдэж байна. Хэдэн секундын дотор ирэх ёстой (утасны тохиргооноос хамаарна).` };
}

export async function markReadAction(id: string): Promise<Result> {
  const user = await getUser();
  if (!user) return DENIED;
  await prisma.inboxNotification.updateMany({ where: { id: String(id), employeeId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/notifications");
  return { ok: true, message: "" };
}

export async function markAllReadAction(): Promise<Result> {
  const user = await getUser();
  if (!user) return DENIED;
  const r = await prisma.inboxNotification.updateMany({ where: { employeeId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/", "layout");
  return { ok: true, message: `${r.count} мэдэгдлийг уншсан болголоо.` };
}
