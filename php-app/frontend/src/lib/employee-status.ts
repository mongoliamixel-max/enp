// Display helpers (client-safe). Timely employment status and Mixel To-Do
// application access are shown separately on purpose.
import type { BadgeVariant } from "@/components/ui/badge";

export type AccessFields = { isActive: boolean; accessSuspended: boolean; passwordHash?: string | null; hasPassword?: boolean };

export function accessStatus(e: AccessFields): { key: "ACTIVE" | "PENDING" | "SUSPENDED" | "DISABLED"; label: string; variant: BadgeVariant } {
  const activated = e.hasPassword ?? Boolean(e.passwordHash);
  if (!e.isActive && e.accessSuspended) return { key: "SUSPENDED", label: "Түр хаасан", variant: "warning" };
  if (!e.isActive) return { key: "DISABLED", label: "Хаагдсан", variant: "outline" };
  if (!activated) return { key: "PENDING", label: "Идэвхжүүлэх хүлээгдэж буй", variant: "warning" };
  return { key: "ACTIVE", label: "Идэвхтэй", variant: "success" };
}

export function employmentStatus(e: { employmentStatus: string; timelyStatusLabel?: string | null; timelyEmployeeId?: string | null; hasTimely?: boolean }): { label: string; variant: BadgeVariant } {
  if (e.employmentStatus === "TERMINATED") return { label: "Ажлаас гарсан", variant: "outline" };
  if (e.employmentStatus === "SUSPENDED") return { label: "Түр чөлөөлсөн", variant: "warning" };
  const linked = e.hasTimely ?? Boolean(e.timelyEmployeeId);
  if (!linked) return { label: "Timely-тэй холбогдоогүй", variant: "default" };
  return { label: e.timelyStatusLabel ? `Ажиллаж байгаа (${e.timelyStatusLabel})` : "Ажиллаж байгаа", variant: "success" };
}

export const NOTIFICATION_STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  SCHEDULED: { label: "Товлосон", variant: "primary" },
  QUEUED: { label: "Хүлээгдэж байна", variant: "default" },
  SENDING: { label: "Хүлээгдэж байна", variant: "default" },
  SENT: { label: "API хүлээн авсан", variant: "success" },
  SIMULATED: { label: "Туршилт (илгээгээгүй)", variant: "warning" },
  FAILED: { label: "Амжилтгүй", variant: "destructive" },
  SKIPPED: { label: "Алгассан", variant: "outline" },
  CANCELLED: { label: "Цуцалсан", variant: "outline" },
};

export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  MANUAL: "Гараар",
  SCHEDULED: "Товлосон",
  AUTOMATION: "Автомат",
  SYSTEM: "Систем",
  TEST: "Туршилт",
};

export const EVENT_TYPE_LABELS: Record<string, string> = {
  MANUAL: "Гараар илгээсэн",
  SCHEDULED: "Товлосон мэдэгдэл",
  ATTENDANCE_CHECK_IN: "Ирсэн цагийн сануулга",
  ATTENDANCE_CHECK_OUT: "Явсан цагийн сануулга",
  TIMELY_REQUEST_NEW: "Шинэ хүсэлтийн мэдэгдэл",
  TASK_ASSIGNED: "Шинэ даалгавар",
  TASK_UPDATED: "Даалгавар өөрчлөгдсөн",
  TASK_CANCELLED: "Даалгавар цуцлагдсан",
  TASK_DUE_SOON: "Хугацаа дуусах гэж байна",
  TASK_OVERDUE: "Хугацаа хэтэрсэн",
  TASK_REVIEW: "Хянах ажил",
  TASK_RETURNED: "Дахин хийлгэх",
  REQUEST_NEW: "Шинэ ажлын хүсэлт",
  REQUEST_APPROVED: "Хүсэлт зөвшөөрсөн",
  REQUEST_REJECTED: "Хүсэлт татгалзсан",
  TEST: "Туршилтын мэдэгдэл",
};

export const RULE_LABELS: Record<string, { name: string; description: string }> = {
  ATTENDANCE_CHECK_IN: { name: "Ирсэн цагийн сануулга", description: "Ажлын өдөр ирсэн цагаа бүртгүүлээгүй ажилтанд Timely-ээр сануулна." },
  ATTENDANCE_CHECK_OUT: { name: "Явсан цагийн сануулга", description: "Ирсэн боловч явсан цагаа бүртгүүлээгүй ажилтанд сануулна." },
  TIMELY_REQUEST_NEW: { name: "Шинэ хүсэлтийн мэдэгдэл", description: "Timely-д шинэ хүсэлт гарахад хариуцсан удирдлагад нэг удаа мэдэгдэнэ." },
};

export const WEEKDAY_LABELS = ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"];
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** One role label per person (the highest), instead of a badge per role. */
export function roleOf(roles: string[]): { label: string; variant: BadgeVariant } {
  if (roles.includes("SYSTEM_ADMIN")) return { label: "Админ", variant: "primary" };
  if (roles.includes("MANAGER")) return { label: "Менежер", variant: "primary" };
  return { label: "Ажилтан", variant: "outline" };
}

/** Where the record comes from — test accounts are labelled here, once. */
export function timelyState(e: { employmentStatus: string; timelyStatusLabel?: string | null; hasTimely: boolean; test: boolean }): { label: string; variant: BadgeVariant } {
  if (e.test) return { label: "Туршилтын бүртгэл", variant: "outline" };
  return employmentStatus(e);
}
