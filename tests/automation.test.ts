// Attendance reminders (mock Timely): first/second reminder, recorded in
// between, requests, non-working days, API errors and duplicate protection.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { setSetting } from "@/server/settings";
import { mockAttendance } from "@/server/timely/mock";
import { decide, dueStage, nextRuleRun, runAttendanceRule } from "@/server/automation/attendance";
import { ubDate } from "@/lib/format";
import { mkDept, mkEmp, resetDb, setLiveTimely, setMockTimely } from "./helpers";

// 2026-12-22 is a Tuesday (Asia/Ulaanbaatar).
const DAY = "2026-12-22";
const at = (h: number, m: number, day = 22) => ubDate(2026, 12, day, h, m);

async function enable(key = "ATTENDANCE_CHECK_IN", data: Record<string, unknown> = {}) {
  await prisma.automationRule.update({ where: { key }, data: { enabled: true, ...data } });
}

async function people() {
  const d = await mkDept("Борлуулалт");
  const late = await mkEmp("Хоцорсон", { departmentId: d.id, timelyId: 201 });
  const ontime = await mkEmp("Цагтаа", { departmentId: d.id, timelyId: 202 });
  const leave = await mkEmp("Чөлөөтэй", { departmentId: d.id, timelyId: 203 });
  const broken = await mkEmp("Алдаатай", { departmentId: d.id, timelyId: 204 });
  const noTimely = await mkEmp("Timely-гүй", { departmentId: d.id });
  mockAttendance.set(202, DAY, { clockIn: "08:55" });
  mockAttendance.set(203, DAY, { requests: "present" });
  mockAttendance.set(204, DAY, "error");
  return { d, late, ontime, leave, broken, noTimely };
}

beforeEach(async () => {
  await resetDb();
  setMockTimely();
  mockAttendance.reset();
  process.env.TIMELY_AUTOMATION_ENABLED = "true";
});
afterEach(() => {
  process.env.TIMELY_AUTOMATION_ENABLED = "false";
});

describe("Сануулгын цаг (цэвэр функц)", () => {
  const rule = { firstTime: "09:05", secondTime: "09:20" };
  it("эхний ба давтан сануулгын цонхыг зөв тодорхойлно", () => {
    expect(dueStage(rule, at(9, 4), 60)).toBeNull();
    expect(dueStage(rule, at(9, 5), 60)?.stage).toBe(1);
    expect(dueStage(rule, at(9, 19), 60)?.stage).toBe(1);
    expect(dueStage(rule, at(9, 20), 60)?.stage).toBe(2);
    expect(dueStage(rule, at(10, 21), 60)).toBeNull(); // хоцорсон cron: хуучирсан сануулга илгээхгүй
  });
  it("шийдвэр: бүртгэлтэй, хүсэлттэй, тодорхойгүй өгөгдөлд илгээхгүй", () => {
    expect(decide("ATTENDANCE_CHECK_IN", undefined)).toBe("NO_DATA");
    expect(decide("ATTENDANCE_CHECK_IN", { date: DAY, clockIn: null, clockOut: null, requests: "unknown" })).toBe("REQUESTS_UNREADABLE");
    expect(decide("ATTENDANCE_CHECK_IN", { date: DAY, clockIn: null, clockOut: null, requests: "present" })).toBe("HAS_REQUEST");
    expect(decide("ATTENDANCE_CHECK_IN", { date: DAY, clockIn: "09:00", clockOut: null, requests: "none" })).toBe("RECORDED");
    expect(decide("ATTENDANCE_CHECK_IN", { date: DAY, clockIn: null, clockOut: null, requests: "none" })).toBeNull();
    expect(decide("ATTENDANCE_CHECK_OUT", { date: DAY, clockIn: null, clockOut: null, requests: "none" })).toBe("NO_CHECK_IN");
    expect(decide("ATTENDANCE_CHECK_OUT", { date: DAY, clockIn: "09:00", clockOut: null, requests: "none" })).toBeNull();
  });
  it("дараагийн ажиллах цаг ажлын бус өдрийг алгасна", () => {
    const r = { enabled: true, firstTime: "09:05", secondTime: "09:20", weekdays: "1,2,3,4,5" };
    // Friday evening -> Monday 09:05, unless Monday is a holiday.
    expect(nextRuleRun(r, at(19, 0, 25), [])?.toISOString()).toBe(at(9, 5, 28).toISOString());
    expect(nextRuleRun(r, at(19, 0, 25), ["2026-12-28"])?.toISOString()).toBe(at(9, 5, 29).toISOString());
  });
});

describe("Ирсэн цагийн сануулга", () => {
  it("идэвхгүй эсвэл сервер дээр унтраалттай бол юу ч хийхгүй", async () => {
    await people();
    expect((await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6))).status).toBe("SKIPPED");
    await enable();
    process.env.TIMELY_AUTOMATION_ENABLED = "false";
    const r = await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6));
    expect(r.status).toBe("SKIPPED");
    expect(await prisma.notification.count()).toBe(0);
  });

  it("эхний сануулга: зөвхөн бүртгүүлээгүй хүнд; API алдааг ирээгүй гэж үзэхгүй", async () => {
    const p = await people();
    await enable();
    const r = await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6));
    expect(r).toMatchObject({ status: "OK", stage: 1, reminded: 1 });
    expect(r.skipped).toMatchObject({ RECORDED: 1, HAS_REQUEST: 1, API_ERROR: 1 });
    const sent = await prisma.notification.findMany();
    expect(sent.map((n) => n.employeeId)).toEqual([p.late.id]);
    expect(sent[0]).toMatchObject({ eventType: "ATTENDANCE_CHECK_IN", automationKey: "ATTENDANCE_CHECK_IN", title: "Цаг бүртгэлийн сануулга", body: expect.stringContaining("ирсэн цаг") });
    expect(sent.some((n) => n.employeeId === p.noTimely.id)).toBe(false);
  });

  it("дахин ажиллавал давхар илгээхгүй (idempotent)", async () => {
    await people();
    await enable();
    await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6));
    const again = await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 10));
    expect(again.reminded).toBe(0);
    expect(await prisma.notification.count()).toBe(1);
  });

  it("давтан сануулга: хооронд нь бүртгүүлсэн бол илгээхгүй; эхнийх очоогүй хүнд давтахгүй", async () => {
    const d = await mkDept("Санхүү");
    const a = await mkEmp("А", { departmentId: d.id, timelyId: 301 });
    const b = await mkEmp("Б", { departmentId: d.id, timelyId: 302 });
    await mkEmp("В", { departmentId: d.id, timelyId: 303 });
    mockAttendance.set(303, DAY, "error"); // first stage fails for В
    await enable();
    await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6));
    mockAttendance.set(301, DAY, { clockIn: "09:12" }); // А arrives in between
    mockAttendance.set(303, DAY, {}); // В's data is back but got no first reminder
    const r = await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 21));
    expect(r).toMatchObject({ stage: 2, candidates: 2, reminded: 1 });
    const second = await prisma.notification.findMany({ where: { dedupeKey: { endsWith: ":2" } } });
    expect(second.map((n) => n.employeeId)).toEqual([b.id]);
    expect(second[0].title).toBe("Цаг бүртгэлийн давтан сануулга");
    expect(await prisma.notification.count({ where: { employeeId: a.id } })).toBe(1);
    // Never more than 2 per event.
    await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 40));
    expect(await prisma.notification.count({ where: { employeeId: b.id } })).toBe(2);
  });

  it("амралтын өдөр, ажлын бус гараг, хамрах хүрээнээс гадуур хүнд илгээхгүй", async () => {
    const p = await people();
    await enable();
    await setSetting("attendance.nonWorkingDates", JSON.stringify([DAY]));
    expect((await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6))).reason).toMatch(/Амралтын/);
    expect((await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6, 26))).reason).toMatch(/Ажлын өдөр биш/); // Saturday
    await setSetting("attendance.nonWorkingDates", "[]");
    const other = await mkDept("Өөр");
    await enable("ATTENDANCE_CHECK_IN", { scope: "DEPARTMENTS", departmentIds: JSON.stringify([other.id]) });
    expect((await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6))).candidates).toBe(0);
    await enable("ATTENDANCE_CHECK_IN", { scope: "EMPLOYEES", employeeIds: JSON.stringify([p.late.id]) });
    expect((await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6))).reminded).toBe(1);
    expect(await prisma.notification.count()).toBe(1);
  });

  it("мэдэгдэл хаасан ажилтанд илгээхгүй; шалгалт (dry-run) юу ч бичихгүй", async () => {
    const p = await people();
    await prisma.employee.update({ where: { id: p.late.id }, data: { notificationsEnabled: false } });
    await enable();
    const dry = await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6), { dryRun: true });
    expect(dry.reminded).toBe(0);
    expect(await prisma.attendanceReminderEvent.count()).toBe(0);
    expect(await prisma.notification.count()).toBe(0);
  });

  it("жинхэнэ горимд attendance:read эрхгүй бол ажиллахгүй", async () => {
    setLiveTimely();
    await setSetting("timely.scopes", "notification:send");
    await people();
    await enable();
    const r = await runAttendanceRule("ATTENDANCE_CHECK_IN", at(9, 6));
    expect(r.status).toBe("SKIPPED");
    expect(r.reason).toMatch(/attendance:read/);
  });
});

describe("Явсан цагийн сануулга", () => {
  it("ирсэн боловч явсан цаггүй хүнд л сануулна", async () => {
    const d = await mkDept("Үйлдвэр");
    const stay = await mkEmp("Явсангүй", { departmentId: d.id, timelyId: 401 });
    await mkEmp("Ирээгүй", { departmentId: d.id, timelyId: 402 });
    await mkEmp("Явсан", { departmentId: d.id, timelyId: 403 });
    mockAttendance.set(401, DAY, { clockIn: "09:00" });
    mockAttendance.set(403, DAY, { clockIn: "09:00", clockOut: "18:05" });
    await enable("ATTENDANCE_CHECK_OUT");
    const r = await runAttendanceRule("ATTENDANCE_CHECK_OUT", at(18, 11));
    expect(r).toMatchObject({ stage: 1, reminded: 1 });
    expect(r.skipped).toMatchObject({ NO_CHECK_IN: 1, RECORDED: 1 });
    const n = await prisma.notification.findFirstOrThrow();
    expect(n.employeeId).toBe(stay.id);
    expect(n.body).toContain("Таны явсан цаг бүртгэгдээгүй байна");
  });
});
