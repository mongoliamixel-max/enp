// MOCK Timely service — used when no real API key is configured (or
// TIMELY_MOCK=true). Every name is visibly labelled "(туршилт)"; nothing here
// touches the network and no real notification is ever sent.
import type { EmployeeListResult, SendInput, SendResult, TimelyCompany, TimelyQuota } from "@/server/timely/client";

export const MOCK_COMPANY: TimelyCompany = { id: 0, name: "Туршилтын байгууллага (MOCK)" };

const div = (id: number, name: string) => ({ id, name });
export const MOCK_DIVISIONS = [div(9001, "Борлуулалт (туршилт)"), div(9002, "Санхүү (туршилт)"), div(9003, "Агуулах (туршилт)")];

export const MOCK_WORKERS = [
  { workerId: 900001, firstName: "Болд", lastName: "Туршилт", phone: null, position: "Борлуулалтын менежер", employmentStatus: "Үндсэн", division: MOCK_DIVISIONS[0] },
  { workerId: 900002, firstName: "Сараа", lastName: "Туршилт", phone: null, position: "Борлуулагч", employmentStatus: "Үндсэн", division: MOCK_DIVISIONS[0] },
  { workerId: 900003, firstName: "Дорж", lastName: "Туршилт", phone: null, position: "Борлуулагч", employmentStatus: "Үндсэн", division: MOCK_DIVISIONS[0] },
  { workerId: 900004, firstName: "Оюун", lastName: "Туршилт", phone: null, position: "Нягтлан бодогч", employmentStatus: "Үндсэн", division: MOCK_DIVISIONS[1] },
  { workerId: 900005, firstName: "Ганаа", lastName: "Туршилт", phone: null, position: "Агуулахын ажилтан", employmentStatus: "Үндсэн", division: MOCK_DIVISIONS[2] },
];

let mockQuota: TimelyQuota = { sends: { limit: 100, remaining: 100 }, broadcasts: { limit: 5, remaining: 5 }, resetsAt: "" };
const seenKeys = new Map<string, number>();
let nextId = 1;

export const mockTimely = {
  company: async (): Promise<TimelyCompany> => MOCK_COMPANY,
  employees: async (): Promise<EmployeeListResult> => ({ workers: MOCK_WORKERS.map((w) => ({ ...w })), invalid: 0 }),
  /** Behaves like POST /notifications (idempotency, unmatched, quota) without sending anything. */
  send: async (input: SendInput): Promise<SendResult> => {
    const dup = seenKeys.get(input.idempotencyKey);
    if (dup) return { ok: true, notificationId: dup, recipientCount: 0, unmatchedWorkerIds: [], duplicate: true, quota: mockQuota };
    const known = new Set<number>(MOCK_WORKERS.map((w) => w.workerId));
    const unmatched = input.workerIds.filter((id) => !known.has(id));
    if (unmatched.length === input.workerIds.length) {
      return { ok: false, httpStatus: 422, kind: "no_match", message: "Мэдэгдэл хүлээн авах идэвхтэй ажилтан олдсонгүй (MOCK)", unmatchedWorkerIds: unmatched };
    }
    const id = nextId++;
    seenKeys.set(input.idempotencyKey, id);
    mockQuota = { ...mockQuota, sends: { ...mockQuota.sends, remaining: Math.max(0, mockQuota.sends.remaining - 1) } };
    return { ok: true, notificationId: id, recipientCount: input.workerIds.length - unmatched.length, unmatchedWorkerIds: unmatched, duplicate: false, quota: mockQuota };
  },
};

// ---- attendance (MOCK). Tests set exact days; otherwise a day with no
// clock-in, no clock-out and no requests is returned for known workers.
import type { TimelyAttendanceDay, TimelyRequestType } from "@/server/timely/client";
import { TimelyError } from "@/server/timely/client";

const mockDays = new Map<string, Partial<TimelyAttendanceDay> | "missing" | "error">();
export const mockAttendance = {
  set(workerId: number, date: string, day: Partial<TimelyAttendanceDay> | "missing" | "error") {
    mockDays.set(`${workerId}:${date}`, day);
  },
  reset() {
    mockDays.clear();
  },
};

export const mockTimelyExtra = {
  attendance: async (workerId: number, dateFrom: string, dateTo: string) => {
    const days: TimelyAttendanceDay[] = [];
    if (dateFrom === dateTo) {
      const v = mockDays.get(`${workerId}:${dateFrom}`);
      if (v === "error") throw new TimelyError("MOCK: Timely түр алдаа", 503, "server");
      if (v !== "missing") days.push({ date: dateFrom, clockIn: null, clockOut: null, requests: "none", ...(v ?? {}) });
    }
    return { workerId, days, invalid: 0 };
  },
  requestTypes: async (): Promise<TimelyRequestType[]> => [
    { id: 1, code: "mock_leave", name: "Чөлөө (туршилт)", groupCode: "unworked" },
    { id: 2, code: "mock_remote", name: "Зайнаас ажиллах (туршилт)", groupCode: "worked" },
  ],
};
