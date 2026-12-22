// Shared enumerations and Mongolian labels (safe for client and server).

export const APP_NAME = "Mixel To-Do";

// ------------------------------------------------------------------ roles

export const ROLES = ["SYSTEM_ADMIN", "MANAGER", "EMPLOYEE"] as const;
export type RoleCode = (typeof ROLES)[number];
export const isRoleCode = (v: string): v is RoleCode => (ROLES as readonly string[]).includes(v);

export const ROLE_LABELS: Record<RoleCode, string> = {
  SYSTEM_ADMIN: "Системийн админ",
  MANAGER: "Менежер",
  EMPLOYEE: "Ажилтан",
};

// ------------------------------------------------------------------ tasks

export const ASSIGNEE_STATUSES = ["NEW", "ACCEPTED", "IN_PROGRESS", "DONE", "CANCELLED"] as const;
export type AssigneeStatus = (typeof ASSIGNEE_STATUSES)[number];
export const isAssigneeStatus = (v: string): v is AssigneeStatus => (ASSIGNEE_STATUSES as readonly string[]).includes(v);

export const STATUS_LABELS: Record<AssigneeStatus, string> = {
  NEW: "Шинэ",
  ACCEPTED: "Хүлээн авсан",
  IN_PROGRESS: "Хийж байна",
  DONE: "Дуусгасан",
  CANCELLED: "Цуцалсан",
};

export const OPEN_STATUSES: readonly AssigneeStatus[] = ["NEW", "ACCEPTED", "IN_PROGRESS"];

/** Transitions the assigned employee may make on their own row. */
export const EMPLOYEE_TRANSITIONS: Record<AssigneeStatus, readonly AssigneeStatus[]> = {
  NEW: ["ACCEPTED", "IN_PROGRESS"],
  ACCEPTED: ["IN_PROGRESS", "DONE"],
  IN_PROGRESS: ["DONE"],
  DONE: [],
  CANCELLED: [],
};

/** The one main action shown on a task card for the assignee. */
export const NEXT_ACTION: Partial<Record<AssigneeStatus, { to: AssigneeStatus; label: string }>> = {
  NEW: { to: "ACCEPTED", label: "Хүлээн авах" },
  ACCEPTED: { to: "IN_PROGRESS", label: "Эхлүүлэх" },
  IN_PROGRESS: { to: "DONE", label: "Дуусгах" },
};

export const TASK_EVENT_LABELS: Record<string, string> = {
  CREATED: "Даалгавар үүсгэсэн",
  UPDATED: "Мэдээллийг өөрчилсөн",
  CANCELLED: "Цуцалсан",
  ASSIGNED: "Ажилтан нэмсэн",
  UNASSIGNED: "Ажилтныг хассан",
  ACCEPTED: "Хүлээн авсан",
  STARTED: "Ажлыг эхлүүлсэн",
  COMPLETED: "Дуусгасан",
  APPROVED: "Ажлыг хүлээн зөвшөөрсөн",
  RETURNED: "Дахин хийлгэхээр буцаасан",
  EXTENDED: "Хугацааг сунгасан",
  CHANGE_APPROVED: "Өөрчлөх хүсэлтийг зөвшөөрсөн",
};

export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 1000;
export const NOTE_MAX = 500;

// ------------------------------------------------------------------ requests

export const REQUEST_TYPES = ["EXTEND_DEADLINE", "CHANGE_TASK", "ISSUE"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const isRequestType = (v: string): v is RequestType => (REQUEST_TYPES as readonly string[]).includes(v);

export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  EXTEND_DEADLINE: "Ажлын хугацаа сунгах",
  CHANGE_TASK: "Ажлын даалгавар өөрчлөх",
  ISSUE: "Ажлын асуудал шийдвэрлүүлэх",
};

export const REQUEST_TYPE_HINTS: Record<RequestType, string> = {
  EXTEND_DEADLINE: "Ажлаа хугацаандаа дуусгах боломжгүй бол",
  CHANGE_TASK: "Даалгаврын агуулгыг өөрчлөх шаардлагатай бол",
  ISSUE: "Ажил гүйцэтгэхэд саад гарсан бол",
};

export const REQUEST_STATUS_LABELS: Record<string, string> = {
  PENDING: "Хүлээгдэж байна",
  APPROVED: "Зөвшөөрсөн",
  REJECTED: "Татгалзсан",
  CANCELLED: "Цуцалсан",
};

// ------------------------------------------------------------------ notifications

export const NOTIFICATION_STATUS_LABELS: Record<string, string> = {
  QUEUED: "Дараалалд",
  SENDING: "Илгээж байна",
  SENT: "Timely хүлээн авсан",
  SIMULATED: "Туршилт (илгээгээгүй)",
  FAILED: "Амжилтгүй",
  SKIPPED: "Алгассан",
  CANCELLED: "Цуцалсан",
};

export const EMPLOYMENT_LABELS: Record<string, string> = {
  ACTIVE: "Ажиллаж байгаа",
  SUSPENDED: "Түр хаасан",
  TERMINATED: "Ажлаас гарсан",
};
