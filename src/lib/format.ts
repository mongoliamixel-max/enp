// All dates are shown in Asia/Ulaanbaatar time. Mongolia has used a fixed
// UTC+8 offset with no DST since 2017, so a constant offset is exact.
const UB_OFFSET_MS = 8 * 60 * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, "0");

/** Calendar parts of `d` as seen in Ulaanbaatar. */
export function ubParts(d: Date) {
  const ub = new Date(d.getTime() + UB_OFFSET_MS);
  return {
    year: ub.getUTCFullYear(),
    month: ub.getUTCMonth() + 1,
    day: ub.getUTCDate(),
    hour: ub.getUTCHours(),
    minute: ub.getUTCMinutes(),
    weekday: ub.getUTCDay(), // 0 = Sunday
  };
}

/** A Date for the given UB wall-clock time. */
export function ubDate(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - UB_OFFSET_MS);
}

export function ubDayKey(d: Date): string {
  const p = ubParts(d);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function formatDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const p = ubParts(typeof d === "string" ? new Date(d) : d);
  return `${p.year}.${pad(p.month)}.${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** Stable text for server-rendered progress and subsequent client polls. */
export function formatSyncTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? `${formatDateTime(date)}:${pad(date.getUTCSeconds())}` : "—";
}

const WEEKDAYS = ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"];

export function formatToday(now: Date): string {
  const p = ubParts(now);
  return `${p.month}-р сарын ${p.day}, ${WEEKDAYS[p.weekday]} гараг`;
}

/** "Өнөөдөр 18:00", "Маргааш 10:30", "Өчигдөр 09:00", "12/24 15:00" (UB time). */
export function formatDue(d: Date | null | undefined, now = new Date()): string {
  if (!d) return "Хугацаагүй";
  const p = ubParts(d);
  const time = `${pad(p.hour)}:${pad(p.minute)}`;
  const dayDiff = Math.round((ubDate(p.year, p.month, p.day).getTime() - ubDate(ubParts(now).year, ubParts(now).month, ubParts(now).day).getTime()) / 86400000);
  if (dayDiff === 0) return `Өнөөдөр ${time}`;
  if (dayDiff === 1) return `Маргааш ${time}`;
  if (dayDiff === -1) return `Өчигдөр ${time}`;
  const year = p.year !== ubParts(now).year ? `${p.year}.` : "";
  return `${year}${pad(p.month)}/${pad(p.day)} ${time}`;
}

/** Value for <input type="datetime-local"> in UB time. */
export function toInputValue(d: Date | null | undefined): string {
  if (!d) return "";
  const p = ubParts(d);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Parse "YYYY-MM-DDTHH:mm" (or "YYYY-MM-DD HH:mm") as Ulaanbaatar wall-clock time. */
export function parseInputDateTime(v: string | null | undefined): Date | null {
  if (!v) return null;
  const m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/);
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const d = ubDate(year, month, day, hour, minute);
  const back = ubParts(d);
  if (back.month !== month || back.day !== day) return null; // e.g. 02-31
  return d;
}

/** Normalize a phone number to its digits; Mongolian numbers compare on the last 8 digits. */
export function normalizePhone(p: string | null | undefined): string | null {
  if (!p) return null;
  const digits = p.replace(/\D/g, "");
  if (digits.length < 6) return null;
  return digits.length > 8 ? digits.slice(-8) : digits;
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)) + "…";
}

/** "Б.Болд" from last + first name, falling back to the full name. */
export function shortName(e: { firstName?: string | null; lastName?: string | null; fullName: string }): string {
  if (e.firstName && e.lastName) return `${e.lastName.slice(0, 1)}.${e.firstName}`;
  return e.fullName;
}

export function firstNameOf(e: { firstName?: string | null; fullName: string }): string {
  if (e.firstName) return e.firstName;
  const words = e.fullName.replace(/\([^)]*\)/g, " ").split(/\s+/).filter(Boolean);
  return words.pop() ?? e.fullName;
}
