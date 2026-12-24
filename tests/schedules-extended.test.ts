// Daily (several times), weekly, monthly (incl. last day), interval schedules,
// end date, channels, duplicate prevention and outage recovery.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createSchedule, nextOccurrence, previewOccurrences, processDueSchedules, runScheduleNow, sendNow, setScheduleStatus } from "@/server/notifications/schedules";
import { ubDate } from "@/lib/format";
import type { ScheduleShape } from "@/lib/schedule-time";
import { org, resetDb, setMockTimely } from "./helpers";

const at = (m: number, d: number, h: number, min = 0) => ubDate(2026, m, d, h, min);
type ShapeIn = { repeat: string; date?: string; time?: string; weekdaysStr?: string; extraTimes?: string; monthDays?: string; intervalMinutes?: number; endDate?: string };
const shape = (o: ShapeIn): ScheduleShape => ({
  repeat: o.repeat,
  startDate: o.date ?? "2026-12-01",
  timeOfDay: o.time ?? "09:00",
  weekdays: o.weekdaysStr ?? null,
  extraTimes: o.extraTimes ?? null,
  monthDays: o.monthDays ?? null,
  intervalMinutes: o.intervalMinutes ?? null,
  endDate: o.endDate ?? null,
});

beforeEach(async () => {
  await resetDb();
  setMockTimely();
});

describe("nextOccurrence (Asia/Ulaanbaatar)", () => {
  it("өдөр бүр хэд хэдэн цагт", () => {
    const s = shape({ repeat: "DAILY", weekdaysStr: "0,1,2,3,4,5,6", extraTimes: "13:00,17:30" });
    expect(previewOccurrences(s, at(12, 10, 12, 0), 4).map((d) => d.toISOString())).toEqual([at(12, 10, 13), at(12, 10, 17, 30), at(12, 11, 9), at(12, 11, 13)].map((d) => d.toISOString()));
  });

  it("долоо хоногийн сонгосон өдрүүд", () => {
    // 2026-12-07 is a Monday
    const s = shape({ repeat: "WEEKLY", weekdaysStr: "1,3" });
    expect(previewOccurrences(s, at(12, 7, 10), 3).map((d) => d.toISOString())).toEqual([at(12, 9, 9), at(12, 14, 9), at(12, 16, 9)].map((d) => d.toISOString()));
  });

  it("сарын өдрүүд: 31 байхгүй сард алгасна, L = сүүлийн өдөр", () => {
    const s = shape({ repeat: "MONTHLY", monthDays: "31,L", date: "2026-01-01" });
    const runs = previewOccurrences(s, ubDate(2026, 1, 1, 0, 0), 4).map((d) => d.toISOString());
    // Jan 31 (both 31 and L, once), Feb 28 (L), Mar 31, Apr 30 (L only)
    expect(runs).toEqual([ubDate(2026, 1, 31, 9, 0), ubDate(2026, 2, 28, 9, 0), ubDate(2026, 3, 31, 9, 0), ubDate(2026, 4, 30, 9, 0)].map((d) => d.toISOString()));
  });

  it("N минут тутам (эхлэх цагаас), дуусах огноотой", () => {
    const s = shape({ repeat: "INTERVAL", intervalMinutes: 90, date: "2026-12-10", time: "08:00", endDate: "2026-12-10" });
    const runs = previewOccurrences(s, at(12, 10, 7), 20);
    expect(runs[0].toISOString()).toBe(at(12, 10, 8).toISOString());
    expect(runs[1].toISOString()).toBe(at(12, 10, 9, 30).toISOString());
    expect(runs.at(-1)!.getTime()).toBeLessThanOrEqual(at(12, 10, 23, 59).getTime() + 59_999);
    expect(nextOccurrence(s, at(12, 11, 0))).toBeNull();
  });
});

describe("Товлолт үүсгэх, илгээх", () => {
  it("60 минутаас бага завсар, буруу сарын өдөр, эхлэхээс өмнөх дуусах огноог татгалзана", async () => {
    const o = await org();
    const input = { title: "a", body: "b", recipientIds: [o.e1.id], date: "2026-12-30", time: "09:00", weekdays: [] };
    await expect(createSchedule(o.admin, { ...input, repeat: "INTERVAL", intervalMinutes: "30" }, at(12, 24, 9))).rejects.toThrow(/60/);
    await expect(createSchedule(o.admin, { ...input, repeat: "MONTHLY", monthDays: "0,40" }, at(12, 24, 9))).rejects.toThrow(/1–31/);
    await expect(createSchedule(o.admin, { ...input, repeat: "DAILY", endDate: "2026-12-01" }, at(12, 24, 9))).rejects.toThrow(/Дуусах/);
    await expect(createSchedule(o.admin, { ...input, repeat: "ONCE", link: "https://evil.example.com" }, at(12, 24, 9))).rejects.toThrow(/хуудас/);
  });

  it("өдөр бүр 2 удаа: тус бүр нэг л удаа, давхар cron давхардуулахгүй, дуусах огноогоор дуусна", async () => {
    const o = await org();
    const s = await createSchedule(o.admin, { title: "Сануулга", body: "b", recipientIds: [o.e1.id], repeat: "DAILY", date: "2026-12-25", time: "09:00", extraTimes: "15:00", endDate: "2026-12-25", weekdays: [] }, at(12, 24, 9));
    await Promise.all([processDueSchedules(at(12, 25, 9, 1)), processDueSchedules(at(12, 25, 9, 1))]);
    await processDueSchedules(at(12, 25, 15, 1));
    await processDueSchedules(at(12, 26, 9, 1));
    expect(await prisma.notification.count({ where: { scheduleId: s.id } })).toBe(2);
    expect((await prisma.scheduledNotification.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("COMPLETED");
  });

  it("cron удаан зогссоны дараа: хуучирсан давталтыг нэг бүрчлэн нөхөхгүй, дараагийн хэвийн цагаас үргэлжилнэ", async () => {
    const o = await org();
    const s = await createSchedule(o.admin, { title: "a", body: "b", recipientIds: [o.e1.id], repeat: "INTERVAL", intervalMinutes: "60", date: "2026-12-25", time: "08:00", weekdays: [] }, at(12, 24, 9));
    // server down 08:00 → 14:10
    const r = await processDueSchedules(at(12, 25, 14, 10));
    expect(r.skippedLate + r.sent).toBe(1);
    const after = await prisma.scheduledNotification.findUniqueOrThrow({ where: { id: s.id } });
    expect(after.nextRunAt!.getTime()).toBeGreaterThan(at(12, 25, 12, 0).getTime());
    expect(await prisma.notification.count({ where: { scheduleId: s.id } })).toBeLessThanOrEqual(1);
  });

  it("Web Push суваг: Timely-гүй ажилтан ч хүлээн авагч болж, WEB_PUSH мөр үүснэ", async () => {
    const o = await org(); // admin has no Timely link
    const r = await sendNow(o.admin, { title: "a", body: "b", recipientIds: [o.admin.id], channel: "WEB_PUSH", link: "/tasks" });
    expect(r.count).toBe(1);
    expect(await prisma.notification.findMany({ where: { batchId: r.batchId }, select: { channel: true } })).toEqual([{ channel: "WEB_PUSH" }]);
    await expect(sendNow(o.admin, { title: "a", body: "b", recipientIds: [o.admin.id], channel: "TIMELY" })).rejects.toThrow(/боломжгүй/);
  });

  it("хэлтсээр сонгох нь сервер дээр шийдэгдэнэ", async () => {
    const o = await org();
    const r = await sendNow(o.admin, { title: "a", body: "b", recipientIds: [], departmentIds: [o.sales.id], confirmCount: "3" });
    expect(r.count).toBe(3); // mgr, e1, e2
  });

  it("одоо нэг удаа илгээх, устгахад түүх хадгалагдана", async () => {
    const o = await org();
    const s = await createSchedule(o.admin, { title: "a", body: "b", recipientIds: [o.e1.id], repeat: "WEEKLY", date: "2026-12-25", time: "09:00", weekdays: ["1"] }, at(12, 24, 9));
    expect(await runScheduleNow(o.admin, s.id)).toBe(1);
    await expect(runScheduleNow(o.mgr, s.id)).rejects.toThrow();
    await setScheduleStatus(o.admin, s.id, "DELETE");
    expect(await prisma.scheduledNotification.count()).toBe(0);
    expect(await prisma.notification.count({ where: { eventType: "SCHEDULED" } })).toBe(1);
  });
});
