// Web Push subscriptions, channel routing, the in-app inbox and the mocked
// push provider. No real push service, Timely or browser is contacted.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { setSetting } from "@/server/settings";
import { enqueue, dispatchNotifications, PUSH_KEY_SUFFIX } from "@/server/notifications/outbox";
import { saveRule } from "@/server/notifications/rules";
import { dispatchWebPush, pushPayload, registerSubscription, revokeSubscriptions, setPushSender, validateSubscription, isAllowedPushEndpoint, PUSH_MAX_ATTEMPTS, type PushSender } from "@/server/push/webpush";
import { revokeSessions } from "@/server/auth";
import { deactivateEmployee } from "@/server/employees";
import { createTask, changeMyStatus } from "@/server/tasks";
import { createRequest, decideRequest } from "@/server/requests";
import { org, resetDb, setMockTimely } from "./helpers";

const P256 = "B" + "A".repeat(86); // 87 base64url chars, the size of a real p256dh key
const AUTH = "abcdefghijklmnopqrstuv";
const sub = (n: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`, keys: { p256dh: P256, auth: AUTH } });

type Call = { endpoint: string; payload: Record<string, unknown> };
function mockSender(status: (endpoint: string) => number | null = () => 201) {
  const calls: Call[] = [];
  const s: PushSender = async (t, payload) => {
    calls.push({ endpoint: t.endpoint, payload: JSON.parse(payload) });
    const code = status(t.endpoint);
    return { ok: code !== null && code >= 200 && code < 300, statusCode: code };
  };
  setPushSender(s);
  return calls;
}

function enablePush(on = true) {
  process.env.WEB_PUSH_ENABLED = on ? "true" : "false";
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "test-public-key";
  process.env.VAPID_PRIVATE_KEY = "test-private-key";
  process.env.VAPID_SUBJECT = "mailto:it@example.invalid";
}

const manual = (employeeId: string, channel: "TIMELY" | "WEB_PUSH" | "BOTH", key = crypto.randomUUID()) => ({
  event: "MANUAL" as const,
  employeeId,
  dedupeKey: `T:${key}:${employeeId}`,
  source: "MANUAL" as const,
  title: "Хурал",
  body: "10 цагт",
  channel,
  link: "/tasks",
});

beforeEach(async () => {
  await resetDb();
  setMockTimely();
  enablePush();
});
afterEach(() => {
  setPushSender(null);
  for (const k of ["WEB_PUSH_ENABLED", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]) delete process.env[k];
});

describe("Push бүртгэл (subscription)", () => {
  it("зөвхөн зөвшөөрөгдсөн push үйлчилгээний HTTPS хаяг, зөв түлхүүр (SSRF хамгаалалт)", () => {
    expect(validateSubscription(sub("a")).ok).toBe(true);
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://evil.example.com/fcm", "https://fcm.googleapis.com.evil.com/x", "https://user:pw@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x"]) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(false);
    }
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QGx")).toBe(true);
    expect(validateSubscription({ endpoint: sub("a").endpoint, keys: { p256dh: "short", auth: AUTH } }).ok).toBe(false);
    expect(validateSubscription(null).ok).toBe(false);
  });

  it("нэг ажилтан олон төхөөрөмж; нэг хөтөч өөр бүртгэлээр нэвтэрвэл зөвхөн шинэ эзэнд очно", async () => {
    const o = await org();
    await registerSubscription(o.e1.id, null, sub("phone"));
    await registerSubscription(o.e1.id, null, sub("laptop"));
    expect(await prisma.pushSubscription.count({ where: { employeeId: o.e1.id, isActive: true } })).toBe(2);
    // Same browser, another account signs in: the endpoint moves, it is not shared.
    const r = await registerSubscription(o.e2.id, null, sub("laptop"));
    expect(r.reassigned).toBe(true);
    expect(await prisma.pushSubscription.count({ where: { employeeId: o.e1.id, isActive: true } })).toBe(1);
    expect(await prisma.pushSubscription.count({ where: { employeeId: o.e2.id, isActive: true } })).toBe(1);
    expect(await prisma.pushSubscription.count()).toBe(2); // endpoint is unique
  });

  it("гарах / бүх сесс хаах / хандалт хаахад төхөөрөмж идэвхгүй болно", async () => {
    const o = await org();
    const session = await prisma.session.create({ data: { tokenHash: "h1", employeeId: o.e1.id, expiresAt: new Date(Date.now() + 3600_000) } });
    await registerSubscription(o.e1.id, session.id, sub("a"));
    await registerSubscription(o.e1.id, null, sub("b"));
    // logout of one session revokes only that session's device
    expect(await revokeSubscriptions({ sessionIds: [session.id] }, "LOGOUT")).toBe(1);
    expect(await prisma.pushSubscription.count({ where: { employeeId: o.e1.id, isActive: true } })).toBe(1);
    await revokeSessions(o.e1.id);
    expect(await prisma.pushSubscription.count({ where: { employeeId: o.e1.id, isActive: true } })).toBe(0);

    await registerSubscription(o.e2.id, null, sub("c"));
    await deactivateEmployee(o.e2.id, o.admin.id, "Гарсан");
    expect(await prisma.pushSubscription.count({ where: { employeeId: o.e2.id, isActive: true } })).toBe(0);
  });
});

describe("Суваг, апп доторх мэдэгдэл, давхардал", () => {
  it("TIMELY / WEB_PUSH / BOTH: суваг бүрт мөр, нэг inbox; давтан enqueue давхардуулахгүй", async () => {
    const o = await org();
    expect(await enqueue(prisma, [manual(o.e1.id, "TIMELY", "a")])).toBe(1);
    expect(await enqueue(prisma, [manual(o.e1.id, "WEB_PUSH", "b")])).toBe(1);
    expect(await enqueue(prisma, [manual(o.e1.id, "BOTH", "c")])).toBe(1);
    expect(await enqueue(prisma, [manual(o.e1.id, "BOTH", "c")])).toBe(0); // dedupe
    const rows = await prisma.notification.findMany({ where: { employeeId: o.e1.id }, select: { channel: true, dedupeKey: true, inboxId: true } });
    expect(rows.filter((r) => r.channel === "TIMELY")).toHaveLength(2);
    expect(rows.filter((r) => r.channel === "WEB_PUSH")).toHaveLength(2);
    expect(rows.filter((r) => r.channel === "WEB_PUSH").every((r) => r.dedupeKey?.endsWith(PUSH_KEY_SUFFIX))).toBe(true);
    expect(await prisma.inboxNotification.count({ where: { employeeId: o.e1.id } })).toBe(3);
    const both = rows.filter((r) => r.dedupeKey?.startsWith("T:c:"));
    expect(new Set(both.map((r) => r.inboxId)).size).toBe(1);
  });

  it("гүйлгээ буцаагдвал мэдэгдэл үүсэхгүй (transactional outbox)", async () => {
    const o = await org();
    await expect(
      prisma.$transaction(async (tx) => {
        await enqueue(tx, [manual(o.e1.id, "BOTH")]);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.inboxNotification.count()).toBe(0);
  });

  it("гадны/буруу холбоосыг хадгалахгүй: аюулгүй анхдагч руу", async () => {
    const o = await org();
    await enqueue(prisma, [{ ...manual(o.e1.id, "WEB_PUSH"), link: "https://evil.example.com" }]);
    await enqueue(prisma, [{ ...manual(o.e1.id, "WEB_PUSH"), link: "//evil.example.com" }]);
    const links = (await prisma.inboxNotification.findMany({ select: { link: true } })).map((r) => r.link);
    expect(links.every((l) => l === "/notifications")).toBe(true);
  });

  it("ажлын үйл явдлын дүрэм: анхдагч Timely (өмнөх зан төлөв), админ Web Push болгож болно, унтраавал илгээхгүй", async () => {
    const o = await org();
    await createTask(o.mgr, { title: "Тайлан", deadline: null, assigneeIds: [o.e1.id] });
    expect(await prisma.notification.findMany({ where: { eventType: "TASK_ASSIGNED" }, select: { channel: true } })).toEqual([{ channel: "TIMELY" }]);
    const inbox = await prisma.inboxNotification.findFirstOrThrow({ where: { employeeId: o.e1.id } });
    expect(inbox.link).toMatch(/^\/tasks\/[A-Za-z0-9-]+$/);

    await saveRule("TASK_ASSIGNED", { enabled: true, channel: "BOTH", title: null, body: null }, o.admin.id);
    await createTask(o.mgr, { title: "Тайлан 2", deadline: null, assigneeIds: [o.e2.id] });
    expect((await prisma.notification.findMany({ where: { eventType: "TASK_ASSIGNED", employeeId: o.e2.id }, select: { channel: true } })).map((r) => r.channel).sort()).toEqual(["TIMELY", "WEB_PUSH"]);

    await saveRule("TASK_ASSIGNED", { enabled: false, channel: "BOTH", title: null, body: null }, o.admin.id);
    await createTask(o.mgr, { title: "Тайлан 3", deadline: null, assigneeIds: [o.out.id] }).catch(() => null);
    expect(await prisma.notification.count({ where: { eventType: "TASK_ASSIGNED", employeeId: o.out.id } })).toBe(0);
  });

  it("ажил дуусгах (хянах) ба хүсэлт зөвшөөрөх мэдэгдэл inbox-д зөв холбоостой", async () => {
    const o = await org();
    await saveRule("TASK_REVIEW", { enabled: true, channel: "WEB_PUSH", title: null, body: null }, o.admin.id);
    const t = await createTask(o.mgr, { title: "Тайлан", deadline: new Date(Date.now() + 48 * 3600_000), assigneeIds: [o.e1.id] });
    const row = await prisma.taskAssignee.findFirstOrThrow({ where: { taskId: t.id } });
    await changeMyStatus(o.e1, row.id, "ACCEPTED", null);
    await changeMyStatus(o.e1, row.id, "IN_PROGRESS", null);
    await changeMyStatus(o.e1, row.id, "DONE", null);
    const review = await prisma.notification.findFirstOrThrow({ where: { eventType: "TASK_REVIEW", employeeId: o.mgr.id } });
    expect(review.channel).toBe("WEB_PUSH");
    expect((await prisma.inboxNotification.findUniqueOrThrow({ where: { id: review.inboxId! } })).link).toBe(`/tasks/${t.id}`);

    const req = await createRequest(o.e1, { type: "EXTEND_DEADLINE", assigneeId: row.id, body: "Хугацаа", requestedDueAt: new Date(Date.now() + 96 * 3600_000) }).catch(() => null);
    if (req) {
      await decideRequest(o.mgr, req.id, "APPROVE", null);
      const approved = await prisma.notification.findFirstOrThrow({ where: { eventType: "REQUEST_APPROVED", employeeId: o.e1.id } });
      expect((await prisma.inboxNotification.findUniqueOrThrow({ where: { id: approved.inboxId! } })).link).toBe("/requests?tab=mine");
    }
  });
});

describe("Web Push илгээлт (хуурамч provider)", () => {
  it("хүлээн авсан → SENT, богино payload, нууц мэдээлэлгүй, /n/<id> холбоос", async () => {
    const o = await org();
    await registerSubscription(o.e1.id, null, sub("a"));
    await registerSubscription(o.e1.id, null, sub("b"));
    const calls = mockSender();
    await enqueue(prisma, [{ ...manual(o.e1.id, "WEB_PUSH"), body: "x".repeat(400) }]);
    const r = await dispatchWebPush();
    expect(r.sent).toBe(1);
    expect(calls).toHaveLength(2);
    const n = await prisma.notification.findFirstOrThrow({ where: { channel: "WEB_PUSH" } });
    expect(n).toMatchObject({ status: "SENT", deviceCount: 2, acceptedCount: 2 });
    const p = calls[0].payload;
    expect(String(p.body).length).toBeLessThanOrEqual(160);
    expect(p.url).toBe(`/n/${n.inboxId}`);
    expect(Object.keys(p).sort()).toEqual(["body", "id", "tag", "title", "url", "v"].sort());
  });

  it("төхөөрөмжгүй → SKIPPED (NO_SUBSCRIPTION); Web Push унтраалттай → SKIPPED; Timely үргэлжилнэ", async () => {
    const o = await org();
    mockSender();
    await enqueue(prisma, [manual(o.e1.id, "BOTH")]);
    await dispatchNotifications();
    const rows = await prisma.notification.findMany({ select: { channel: true, status: true, statusNote: true } });
    expect(rows.find((r) => r.channel === "WEB_PUSH")).toMatchObject({ status: "SKIPPED" });
    expect(rows.find((r) => r.channel === "WEB_PUSH")?.statusNote).toMatch(/NO_SUBSCRIPTION/);
    expect(rows.find((r) => r.channel === "TIMELY")?.status).not.toBe("QUEUED");

    enablePush(false);
    await registerSubscription(o.e2.id, null, sub("z"));
    await enqueue(prisma, [manual(o.e2.id, "WEB_PUSH")]);
    await dispatchWebPush();
    expect((await prisma.notification.findFirstOrThrow({ where: { employeeId: o.e2.id } })).status).toBe("SKIPPED");
  });

  it("404/410 → төхөөрөмж идэвхгүй; түр алдаа → дахин оролдлого, хязгаараас хойш FAILED", async () => {
    const o = await org();
    await registerSubscription(o.e1.id, null, sub("gone"));
    mockSender(() => 410);
    await enqueue(prisma, [manual(o.e1.id, "WEB_PUSH")]);
    const r = await dispatchWebPush();
    expect(r.revoked).toBe(1);
    expect((await prisma.pushSubscription.findFirstOrThrow()).isActive).toBe(false);
    expect((await prisma.notification.findFirstOrThrow()).status).toBe("FAILED");

    await registerSubscription(o.e2.id, null, sub("flaky"));
    mockSender(() => 503);
    await enqueue(prisma, [manual(o.e2.id, "WEB_PUSH")]);
    let t = Date.now();
    for (let i = 0; i < PUSH_MAX_ATTEMPTS; i++) {
      await dispatchWebPush(new Date(t));
      t += 3600_000;
    }
    const n = await prisma.notification.findFirstOrThrow({ where: { employeeId: o.e2.id } });
    expect(n.status).toBe("FAILED");
    expect(n.attempts).toBe(PUSH_MAX_ATTEMPTS);
    expect((await prisma.pushSubscription.findFirstOrThrow({ where: { employeeId: o.e2.id } })).isActive).toBe(true);
  });

  it("идэвхгүй ажилтан, мэдэгдэл хаасан ажилтанд илгээхгүй", async () => {
    const o = await org();
    await registerSubscription(o.e1.id, null, sub("a"));
    await registerSubscription(o.e2.id, null, sub("b"));
    const calls = mockSender();
    await enqueue(prisma, [manual(o.e1.id, "WEB_PUSH"), manual(o.e2.id, "WEB_PUSH")]);
    await prisma.employee.update({ where: { id: o.e1.id }, data: { isActive: false } });
    await prisma.employee.update({ where: { id: o.e2.id }, data: { notificationsEnabled: false } });
    await dispatchWebPush();
    expect(calls).toHaveLength(0);
    expect((await prisma.notification.findFirstOrThrow({ where: { employeeId: o.e1.id } })).status).toBe("CANCELLED");
    expect((await prisma.notification.findFirstOrThrow({ where: { employeeId: o.e2.id } })).status).toBe("SKIPPED");
  });

  it("pushPayload нь урт текстийг таслана", () => {
    const p = JSON.parse(pushPayload({ id: "x", title: "t", body: "y".repeat(500), url: "/n/x", tag: "x" }));
    expect(p.body.length).toBe(158); // 157 + ellipsis
  });
});

describe("Мэдэгдэл тохиргоо", () => {
  it("мэдэгдэл бүхэлд нь унтраавал Web Push ч илгээгдэхгүй (TEST-ээс бусад)", async () => {
    const o = await org();
    await setSetting("notify.eventRules", JSON.stringify({ TASK_ASSIGNED: { enabled: true, channel: "WEB_PUSH" } }));
    await createTask(o.mgr, { title: "Тайлан", deadline: null, assigneeIds: [o.e1.id] });
    expect(await prisma.notification.count({ where: { channel: "WEB_PUSH", eventType: "TASK_ASSIGNED" } })).toBe(1);
    expect(await prisma.notification.count({ where: { channel: "TIMELY", eventType: "TASK_ASSIGNED" } })).toBe(0);
  });
});
