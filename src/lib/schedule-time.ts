// Pure schedule arithmetic (Asia/Ulaanbaatar), shared by the server and the
// composer's "next runs" preview. No database or Node APIs here.
import { ubDate, ubDayKey, ubParts } from "@/lib/format";

export const MIN_INTERVAL_MINUTES = 60;
export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function at(day: string, hhmm: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return ubDate(y, m, d, hh, mm);
}

export type ScheduleShape = {
  repeat: string;
  timeOfDay: string;
  startDate: string;
  weekdays: string | null;
  extraTimes?: string | null;
  monthDays?: string | null;
  intervalMinutes?: number | null;
  endDate?: string | null;
};

function lastDayOfMonth(day: string): number {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The first occurrence strictly after `after` (Asia/Ulaanbaatar), or null.
 * Monthly: a day that does not exist in a month (e.g. 31 in April) is skipped
 * that month; "L" is always the last day.
 */
export function nextOccurrence(s: ScheduleShape, after: Date): Date | null {
  const endLimit = s.endDate ? at(s.endDate, "23:59").getTime() + 59_999 : Infinity;
  const within = (t: Date | null) => (t && t.getTime() <= endLimit ? t : null);
  if (s.repeat === "ONCE") {
    const t = at(s.startDate, s.timeOfDay);
    return t > after ? t : null;
  }
  if (s.repeat === "INTERVAL") {
    const step = Math.max(MIN_INTERVAL_MINUTES, s.intervalMinutes ?? 0) * 60_000;
    const anchor = at(s.startDate, s.timeOfDay).getTime();
    if (after.getTime() < anchor) return within(new Date(anchor));
    const k = Math.floor((after.getTime() - anchor) / step) + 1;
    return within(new Date(anchor + k * step));
  }
  const times = [s.timeOfDay, ...(s.extraTimes ? s.extraTimes.split(",") : [])].filter((t) => TIME_RE.test(t)).sort();
  const start = at(s.startDate, "00:00");
  const from = after > start ? after : start;
  const monthly = s.repeat === "MONTHLY";
  const days = new Set((s.weekdays ?? "").split(",").filter(Boolean).map(Number));
  const mdays = new Set((s.monthDays ?? "").split(",").filter(Boolean));
  for (let i = 0; i <= (monthly ? 70 : 14); i++) {
    const day = ubDayKey(new Date(from.getTime() + i * 86400_000));
    if (monthly) {
      const dom = Number(day.slice(8, 10));
      if (!mdays.has(String(dom)) && !(mdays.has("L") && dom === lastDayOfMonth(day))) continue;
    } else if (!days.has(ubParts(at(day, "12:00")).weekday)) continue;
    for (const time of times) {
      const t = at(day, time);
      if (t > after && t >= start) return within(t);
    }
  }
  return null;
}

/** Next `count` occurrences (preview in the composer and schedule list). */
export function previewOccurrences(s: ScheduleShape, from: Date, count = 5): Date[] {
  const out: Date[] = [];
  let cur = from;
  for (let i = 0; i < count; i++) {
    const n = nextOccurrence(s, cur);
    if (!n) break;
    out.push(n);
    cur = n;
  }
  return out;
}

