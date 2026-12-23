import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { searchPeople } from "@/lib/employee-search";
import { pickerPeople, filterEligible } from "@/server/directory";
import { prisma } from "@/server/db";
import { fetchAttendanceSummary, fetchEmployees, getAccessToken, parseEmployeeList, sendNotification, fetchCompany } from "@/server/timely/client";
import { grantedScopes, testConnection } from "@/server/timely/service";
import { dispatchNotifications, enqueue, retryNotification, MAX_ATTEMPTS } from "@/server/notifications/outbox";
import { getSettings, setSetting } from "@/server/settings";
import { org, json, mockFetch, mkEmp, resetDb, sentOk, setLiveTimely, setMockTimely, tokenOk } from "./helpers";

const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  setMockTimely();
});
beforeEach(async () => {
  await resetDb();
  globalThis.fetch = realFetch;
  setMockTimely();
});

const BASE = "https://api.timely.mn/openapi";

it("finds recipients by Mongolian phone only in admin notification pickers", async () => {
  const { admin, mgr, e1, fin } = await org();
  await prisma.employee.update({ where: { id: e1.id }, data: { phone: "99112233" } });
  const list = await pickerPeople(admin, "notify");
  for (const query of ["99112233", "+976 9911-2233", "97699112233", "9911"]) {
    expect(searchPeople(list, query).map(p => p.id)).toEqual([e1.id]);
  }
  expect(searchPeople(list, "99112233", fin.id)).toHaveLength(0);
  expect(searchPeople(list, "12399112233")).toHaveLength(0);
  expect(await pickerPeople(mgr, "notify")).toHaveLength(0);
  expect((await pickerPeople(mgr, "assign")).some(p => "phone" in p)).toBe(false);
  await prisma.employee.update({ where: { id: e1.id }, data: { notificationsEnabled: false } });
  expect(await filterEligible(admin, "notify", [e1.id])).toEqual([]);
});

describe("Timely API нэвтрэлт", () => {
  it("reads the Timely summary by phone or ID without exposing the register", async () => {
    setLiveTimely();
    const result = { workerId: 42, register: "private", workedDays: 4, workedHours: 31.5,
      supposedWorkDays: 5, supposedWorkHours: 40, supposedWorkDaysOfMonth: 22 };
    const calls = mockFetch(url => url.endsWith("/auth/token") ? tokenOk(["attendance:read"]) : json(200, { success: true, result }));
    const from = "2026-12-01", to = "2026-12-05";
    const summary = await fetchAttendanceSummary({ phone: "+976 1234-5678" }, from, to);
    expect(summary.workedHours).toBe(31.5);
    expect(summary).not.toHaveProperty("register");
    expect(calls[1].url).toBe(BASE + "/employees/attendance-summary?dateFrom=2026-12-01&dateTo=2026-12-05&phone=12345678");
    expect(calls[1].headers.authorization).toMatch(/^Bearer eyJ/);
    await expect(fetchAttendanceSummary({ workerId: 42 }, from, to)).resolves.toMatchObject({ workerId: 42 });
    await expect(fetchAttendanceSummary({ workerId: 43 }, from, to)).rejects.toMatchObject({ kind: "invalid_response" });
    await expect(fetchAttendanceSummary({ phone: "123" }, from, to)).rejects.toMatchObject({ kind: "validation" });
    await expect(fetchAttendanceSummary({ workerId: 42 }, to, from)).rejects.toMatchObject({ kind: "validation" });
    expect(calls).toHaveLength(4);
  });

  it("does not reuse scopes from another key", async () => {
    setLiveTimely();
    mockFetch(() => tokenOk(["notification:send"]));
    await testConnection();
    expect(await grantedScopes()).toEqual(["notification:send"]);
    process.env.TIMELY_API_KEY = "timely_sk_other_test_key";
    expect(await grantedScopes()).toEqual([]);
  });

  it("POST /auth/token-оор токен авч кэшлэнэ; 401 үед нэг удаа шинэчилнэ", async () => {
    setLiveTimely();
    let companyCalls = 0;
    const calls = mockFetch((url) => {
      if (url.endsWith("/auth/token")) return tokenOk();
      if (url.endsWith("/company")) {
        companyCalls++;
        return companyCalls === 2 ? json(401, { success: false, message: "Нэвтрэлт амжилтгүй" }) : json(200, { success: true, showMessage: true, message: "ok", result: { id: 128, name: "Mixel ХХК", register: "123" } });
      }
      return json(404, {});
    });
    expect(await fetchCompany()).toEqual({ id: 128, name: "Mixel ХХК" });
    expect(await fetchCompany()).toEqual({ id: 128, name: "Mixel ХХК" }); // 401 -> new token -> retry
    const tokenCalls = calls.filter((c) => c.url === `${BASE}/auth/token`);
    expect(tokenCalls).toHaveLength(2);
    expect(tokenCalls[0]).toMatchObject({ method: "POST", body: { apiKey: "timely_sk_test_0123456789abcdef" } });
    const companyReq = calls.find((c) => c.url === `${BASE}/company`)!;
    expect(companyReq.headers.authorization).toMatch(/^Bearer eyJ/);
  });

  it("буруу түлхүүр (401), эрхгүй (403), success=false-ийг алдаа гэж үзнэ", async () => {
    setLiveTimely();
    mockFetch(() => json(401, { success: false, message: "API түлхүүр хүчингүй байна" }));
    await expect(getAccessToken(true)).rejects.toMatchObject({ kind: "auth", httpStatus: 401 });
    const t = await testConnection();
    expect(t.ok).toBe(false);
    expect(JSON.stringify(t)).not.toContain("timely_sk_");

    mockFetch((url) => (url.endsWith("/auth/token") ? tokenOk(["company:read"]) : json(403, { success: false, message: "Хандах эрх хүрэлцэхгүй байна" })));
    await expect(fetchEmployees()).rejects.toMatchObject({ kind: "scope" });

    mockFetch((url) => (url.endsWith("/auth/token") ? tokenOk() : json(200, { success: false, message: "x" })));
    await expect(fetchEmployees()).rejects.toThrow();
  });

  it("company:read заавал биш: байхгүй бол дутуу гэж үзэхгүй, /company дуудахгүй", async () => {
    setLiveTimely();
    const calls = mockFetch((url) => (url.endsWith("/auth/token") ? tokenOk(["employee:read", "attendance:read", "notification:send"]) : json(500, {})));
    const t = await testConnection();
    expect(t.ok).toBe(true);
    expect(t.missingScopes).toEqual([]);
    expect(calls.some((c) => c.url.endsWith("/company"))).toBe(false);
  });

  it("холболтын шалгалт дутуу эрхийг (notification:send) харуулна", async () => {
    setLiveTimely();
    mockFetch((url) => (url.endsWith("/auth/token") ? tokenOk(["company:read", "employee:read"]) : json(200, { success: true, showMessage: true, message: "ok", result: { id: 1, name: "Mixel" } })));
    const t = await testConnection();
    expect(t.missingScopes).toEqual(["attendance:read", "notification:send"]);
    expect((await getSettings())["timely.companyName"]).toBe("Mixel");
  });
});

describe("Ажилтны жагсаалт — зөвхөн зөвшөөрсөн талбар", () => {
  it("регистр, ТТД, ээлжийн амралт, цалин зэргийг хаяна", () => {
    const r = parseEmployeeList([
      { workerId: 5, firstname: "Болд", lastname: "Бат", phone: "99112233", register: "УБ99010101", tinNumber: "123", position: "Менежер", isFullTime: true, employmentStatus: "Үндсэн", division: { id: 3, name: "Борлуулалт" }, annualLeave: { remainingDays: 10 }, salary: 5000000 },
      { workerId: "bad" },
    ]);
    expect(r.invalid).toBe(1);
    expect(r.workers).toHaveLength(1);
    expect(Object.keys(r.workers[0]).sort()).toEqual(["division", "employmentStatus", "firstName", "lastName", "phone", "position", "workerId"]);
    expect(JSON.stringify(r.workers)).not.toMatch(/УБ99010101|annual|salary|tin/i);
  });
});

describe("POST /notifications", () => {
  it("API түлхүүрийг шууд Bearer-ээр, Idempotency-Key толгойтой, workerIds-ээр илгээнэ", async () => {
    setLiveTimely({ notifications: true });
    const calls = mockFetch(() => sentOk());
    const r = await sendNotification({ title: "Гарчиг", body: "Текст", workerIds: [7, 7, 8], idempotencyKey: "mixel-abc" });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/notifications`);
    expect(calls[0].headers.authorization).toBe("Bearer timely_sk_test_0123456789abcdef");
    expect(calls[0].headers["idempotency-key"]).toBe("mixel-abc");
    expect(calls[0].body).toEqual({ title: "Гарчиг", body: "Текст", to: { workerIds: [7, 8] } });
  });
});

async function liveSetup() {
  setLiveTimely({ notifications: true });
  await setSetting("timely.notificationsActivated", "true");
  await setSetting("timely.notifyTestMode", "false");
  const a = await mkEmp("А", { timelyId: 11 });
  const b = await mkEmp("Б", { timelyId: 12 });
  return { a, b };
}

const q = (employeeId: string, key: string, event: "TASK_ASSIGNED" | "REQUEST_NEW" = "TASK_ASSIGNED") => enqueue(prisma, [{ event, employeeId, dedupeKey: key }]);

describe("Мэдэгдлийн найдвартай дараалал", () => {
  it("ижил текстийг нэг хүсэлтээр илгээж, давхардлаас сэргийлнэ", async () => {
    const { a, b } = await liveSetup();
    await q(a.id, "k1");
    await q(b.id, "k2");
    expect(await q(a.id, "k1")).toBe(0); // duplicate dedupeKey ignored
    const calls = mockFetch(() => sentOk({ recipientCount: 2 }));
    const r = await dispatchNotifications();
    expect(r.sent).toBe(2);
    expect(calls).toHaveLength(1);
    expect((calls[0].body as { to: { workerIds: number[] } }).to.workerIds.sort()).toEqual([11, 12]);
    const rows = await prisma.notification.findMany();
    expect(new Set(rows.map((x) => x.idempotencyKey)).size).toBe(1);
    expect(rows.every((x) => x.status === "SENT" && x.providerId === "918274")).toBe(true);
    expect(JSON.parse((await getSettings())["timely.quota"]).sends.remaining).toBe(87);
    // running again sends nothing
    expect((await dispatchNotifications()).batches).toBe(0);
  });

  it("429: Retry-After хүртэл хүлээж, оролдлогыг тоолохгүй", async () => {
    const { a } = await liveSetup();
    await q(a.id, "k1");
    mockFetch(() => json(429, { success: false, message: "Хэт олон" }, { "Retry-After": "120" }));
    const r = await dispatchNotifications();
    expect(r.requeued).toBe(1);
    const n = await prisma.notification.findFirstOrThrow();
    expect(n.status).toBe("QUEUED");
    expect(n.attempts).toBe(0);
    expect(n.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 100_000);
    expect((await getSettings())["timely.notifyPauseReason"]).toBe("RATE");
  });

  it("401: дахин оролдохгүй, дарааллыг зогсоож, админ дахин илгээх боломжтой", async () => {
    const { a, b } = await liveSetup();
    await q(a.id, "k1");
    await q(b.id, "k2", "REQUEST_NEW");
    const calls = mockFetch(() => json(401, { success: false, message: "Нэвтрэлт амжилтгүй" }));
    const r = await dispatchNotifications();
    expect(r.paused).toBe("AUTH");
    expect(calls).toHaveLength(1); // stopped after the first batch
    const failed = await prisma.notification.findFirstOrThrow({ where: { status: "FAILED" } });
    expect(failed.retryable).toBe(true);
    expect((await dispatchNotifications()).batches).toBe(0); // paused
    expect(await retryNotification(failed.id, a.id)).toBe(true);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: failed.id } })).idempotencyKey).toBeNull(); // new batch after a 401
  });

  it("422 ба unmatched: байнгын алдаа, дахин оролдохгүй", async () => {
    const { a, b } = await liveSetup();
    await q(a.id, "k1");
    await q(b.id, "k2");
    mockFetch(() => sentOk({ unmatched: { workerIds: [12], phones: [], registers: [], tinNumbers: [], divisionIds: [] } }));
    await dispatchNotifications();
    expect((await prisma.notification.findFirstOrThrow({ where: { employeeId: b.id } })).status).toBe("FAILED");
    expect((await prisma.notification.findFirstOrThrow({ where: { employeeId: a.id } })).status).toBe("SENT");

    await q(a.id, "k3", "REQUEST_NEW");
    mockFetch(() => json(422, { success: false, message: "олдсонгүй", result: { unmatched: { workerIds: [11], phones: [], registers: [], tinNumbers: [], divisionIds: [] } } }));
    await dispatchNotifications();
    const n = await prisma.notification.findUniqueOrThrow({ where: { dedupeKey: "k3" } });
    expect(n).toMatchObject({ status: "FAILED", retryable: false, httpStatus: 422 });
    expect(await retryNotification(n.id, a.id)).toBe(false);
  });

  it("5xx/сүлжээ: ижил Idempotency-Key-ээр дахин оролдож, хязгаарын дараа FAILED", async () => {
    const { a } = await liveSetup();
    await q(a.id, "k1");
    const calls = mockFetch(() => json(503, { success: false, message: "down" }));
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await prisma.notification.updateMany({ data: { nextAttemptAt: null } });
      await dispatchNotifications();
    }
    const keys = new Set(calls.map((c) => c.headers["idempotency-key"]));
    expect(calls).toHaveLength(MAX_ATTEMPTS);
    expect(keys.size).toBe(1);
    const n = await prisma.notification.findFirstOrThrow();
    expect(n).toMatchObject({ status: "FAILED", retryable: true, attempts: MAX_ATTEMPTS });
  });

  it("409: хүлээгээд дахин оролдоно; duplicate:true-г илгээсэн гэж тэмдэглэнэ", async () => {
    const { a } = await liveSetup();
    await q(a.id, "k1");
    mockFetch(() => json(409, { success: false, message: "processing" }));
    await dispatchNotifications();
    expect((await prisma.notification.findFirstOrThrow()).status).toBe("QUEUED");
    await prisma.notification.updateMany({ data: { nextAttemptAt: null } });
    mockFetch(() => sentOk({ duplicate: true }));
    await dispatchNotifications();
    const n = await prisma.notification.findFirstOrThrow();
    expect(n.status).toBe("SENT");
    expect(n.statusNote).toContain("Давтан");
  });

  it("квот дуусвал reset хүртэл зогсооно", async () => {
    const { a, b } = await liveSetup();
    await q(a.id, "k1");
    mockFetch(() => sentOk({ quota: { sends: { limit: 100, remaining: 0 }, broadcasts: { limit: 5, remaining: 5 }, resetsAt: "2099-01-01T00:00:00+08:00" } }));
    await dispatchNotifications();
    await q(b.id, "k2", "REQUEST_NEW");
    const r = await dispatchNotifications();
    expect(r.paused).toBe("QUOTA");
    expect((await prisma.notification.findUniqueOrThrow({ where: { dedupeKey: "k2" } })).status).toBe("QUEUED");
  });

  it("жинхэнэ горим идэвхжээгүй бол Timely руу огт хандахгүй (SIMULATED)", async () => {
    setLiveTimely({ notifications: false });
    const a = await mkEmp("А", { timelyId: 11 });
    await q(a.id, "k1");
    const calls = mockFetch(() => sentOk());
    const r = await dispatchNotifications();
    expect(r.simulated).toBe(1);
    expect(calls).toHaveLength(0);
    expect(await prisma.notification.findFirstOrThrow()).toMatchObject({ status: "SIMULATED", isSimulated: true });
  });

  it("туршилтын горимд зөвхөн зөвшөөрсөн жагсаалтад илгээнэ; Timely-гүй, идэвхгүй ажилтныг алгасна", async () => {
    setLiveTimely({ notifications: true });
    await setSetting("timely.notificationsActivated", "true");
    const a = await mkEmp("А", { timelyId: 11 });
    const b = await mkEmp("Б", { timelyId: 12 });
    const c = await mkEmp("В");
    const d = await mkEmp("Г", { timelyId: 14 });
    await prisma.employee.update({ where: { id: d.id }, data: { isActive: false } });
    await setSetting("timely.notifyAllowlist", JSON.stringify([a.id]));
    for (const [e, k] of [[a, "1"], [b, "2"], [c, "3"], [d, "4"]] as const) await q(e.id, k);
    const calls = mockFetch(() => sentOk());
    const r = await dispatchNotifications();
    expect(calls).toHaveLength(1);
    expect((calls[0].body as { to: { workerIds: number[] } }).to.workerIds).toEqual([11]);
    expect(r).toMatchObject({ sent: 1, skipped: 2, cancelled: 1 });
  });
});
