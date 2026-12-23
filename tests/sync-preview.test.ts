// Timely employee list vs the local table: documented-shape report, the
// read-only comparison, and the rule that test accounts are never linked.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { parseEmployeeList } from "@/server/timely/client";
import { previewEmployeeSync } from "@/server/timely/sync-preview";
import { syncEmployees } from "@/server/timely/sync";
import { json, mkDept, mkEmp, mockFetch, resetDb, setLiveTimely, tokenOk } from "./helpers";

const worker = (id: number, extra: Record<string, unknown> = {}) => ({
  workerId: id,
  firstname: `Нэр${id}`,
  lastname: "Овог",
  phone: `9900${String(id).padStart(4, "0")}`,
  register: "УБ00000000",
  tinNumber: "1234567",
  position: "Борлуулагч",
  isFullTime: true,
  employmentStatus: "Үндсэн",
  division: { id: 7, name: "Борлуулалт" },
  annualLeave: null,
  ...extra,
});

function timelyReturns(items: unknown[]) {
  setLiveTimely({ sync: true });
  return mockFetch((url) => (url.endsWith("/auth/token") ? tokenOk() : url.includes("/employees") ? json(200, { success: true, showMessage: false, message: "ok", result: items }) : json(404, {})));
}

beforeEach(async () => {
  await resetDb();
});

describe("Timely ажилтны хариуны бүтэц", () => {
  it("баримт бичигтэй таарвал алдаагүй; регистр, ТТД хадгалахгүй", () => {
    const r = parseEmployeeList([worker(1), worker(2)]);
    expect(r.invalid).toBe(0);
    expect(r.fieldIssues).toEqual({});
    expect(r.unknownFields).toEqual([]);
    expect(Object.keys(r.workers[0])).not.toContain("register");
    expect(JSON.stringify(r.workers)).not.toContain("УБ00000000");
  });

  it("буруу талбар, баримтжуулаагүй талбарыг нэрээр нь тоолно (утгыг хадгалахгүй)", () => {
    const r = parseEmployeeList([worker(1), { ...worker(2), workerId: "2" }, { firstname: "x" }, worker(3, { salary: 5000000 })]);
    expect(r.invalid).toBe(2);
    expect(r.fieldIssues).toEqual({ workerId: 2 });
    expect(r.unknownFields).toEqual(["salary"]);
    expect(JSON.stringify(r)).not.toContain("5000000");
  });
});

describe("Timely-тэй тулгаж шалгах", () => {
  it("юу ч бичихгүйгээр шинэ, холбогдох, шинэчлэгдэх, дотоод бүртгэлийг тооцно", async () => {
    const d = await mkDept("Борлуулалт");
    const linked = await mkEmp("Овог Нэр1", { departmentId: d.id, timelyId: 1 });
    await prisma.employee.update({ where: { id: linked.id }, data: { position: "Хуучин албан тушаал", dataSource: "TIMELY" } });
    const manual = await mkEmp("Гараар нэмсэн", {});
    await prisma.employee.update({ where: { id: manual.id }, data: { phone: "99000002" } });
    const test = await mkEmp("Туршилт", { source: "TEST" });
    await prisma.employee.update({ where: { id: test.id }, data: { isTestParticipant: true, phone: "99000003" } });
    const gone = await mkEmp("Гарсан ажилтан", { timelyId: 99 });
    await prisma.employee.update({ where: { id: gone.id }, data: { dataSource: "TIMELY" } });
    timelyReturns([worker(1), worker(2), worker(3), worker(4)]);

    const before = { emp: await prisma.employee.count(), dept: await prisma.department.count(), runs: await prisma.syncRun.count() };
    const p = await previewEmployeeSync();
    expect(p.ok).toBe(true);
    expect(p.matchesDocs).toBe(true);
    expect(p.fetched).toBe(4);
    expect(p.update.count).toBe(1);
    expect(p.update.fields.position).toBe(1);
    expect(p.link).toEqual({ count: 1, rows: [{ local: "Гараар нэмсэн", timely: "Овог Нэр2" }] });
    expect(p.create.count).toBe(2); // worker 3 is NOT linked to the test account
    expect(p.missing.rows.map((r) => r.name)).toEqual(["Гарсан ажилтан"]);
    expect(p.localOnly.rows.map((r) => [r.name, r.kind])).toEqual(expect.arrayContaining([["Туршилт", "TEST"]]));
    expect(JSON.stringify(p)).not.toMatch(/9900000|УБ0000/); // no phones, no register numbers
    expect({ emp: await prisma.employee.count(), dept: await prisma.department.count(), runs: await prisma.syncRun.count() }).toEqual(before);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: linked.id } })).position).toBe("Хуучин албан тушаал");
  });

  it("эрхгүй (403) үед алдааг харуулж, юу ч өөрчлөхгүй", async () => {
    setLiveTimely({ sync: true });
    mockFetch((url) => (url.endsWith("/auth/token") ? tokenOk(["notification:send"]) : json(403, { success: false, message: "forbidden" })));
    const p = await previewEmployeeSync();
    expect(p.ok).toBe(false);
    expect(p.message).toMatch(/эрх/);
  });

  it("синк туршилтын бүртгэлийг утсаар жинхэнэ ажилтантай холбохгүй", async () => {
    const test = await mkEmp("Туршилт", { source: "TEST" });
    await prisma.employee.update({ where: { id: test.id }, data: { isTestParticipant: true, phone: "99000005" } });
    timelyReturns([worker(5)]);
    const r = await syncEmployees(null);
    expect(r.created).toBe(1);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: test.id } })).timelyEmployeeId).toBeNull();
  });
});
