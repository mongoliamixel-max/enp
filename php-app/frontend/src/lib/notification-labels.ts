// Client-safe copy of EVENT_LABELS from src/server/notifications/templates.ts.
export const EVENT_LABELS: Record<string, string> = {
  TASK_ASSIGNED: "Шинэ даалгавар",
  TASK_UPDATED: "Даалгавар өөрчлөгдсөн",
  TASK_CANCELLED: "Даалгавар цуцлагдсан",
  TASK_DUE_SOON: "Хугацаа дуусах гэж байна",
  TASK_OVERDUE: "Хугацаа хэтэрсэн",
  TASK_REVIEW: "Хянах ажил",
  TASK_RETURNED: "Дахин хийлгэх",
  REQUEST_NEW: "Шинэ хүсэлт",
  REQUEST_APPROVED: "Хүсэлт зөвшөөрсөн",
  REQUEST_REJECTED: "Хүсэлт татгалзсан",
  TEST: "Туршилт",
};
