// Short Mongolian notification texts. They appear on the lock screen, so they
// never contain task titles, names or other business details — the employee
// opens Mixel To-Do to see what it is about. Identical texts let the outbox
// send many recipients in a single Timely request (saves the daily quota).

export const NOTIFICATION_TEMPLATES = {
  TASK_ASSIGNED: {
    title: "Шинэ ажлын даалгавар",
    body: "Танд шинэ ажлын даалгавар оноолоо. Mixel To-Do апп руу орж ажлаа шалгана уу.",
  },
  TASK_UPDATED: {
    title: "Ажлын даалгавар өөрчлөгдлөө",
    body: "Танд оноосон ажлын мэдээлэл өөрчлөгдлөө. Mixel To-Do апп руу орж шалгана уу.",
  },
  TASK_CANCELLED: {
    title: "Ажлын даалгавар цуцлагдлаа",
    body: "Танд оноосон нэг ажил цуцлагдлаа. Mixel To-Do апп руу орж шалгана уу.",
  },
  TASK_DUE_SOON: {
    title: "Ажлын хугацаа дуусах гэж байна",
    body: "Таны нэг ажлын хугацаа удахгүй дуусна. Mixel To-Do апп руу орж шалгана уу.",
  },
  TASK_OVERDUE: {
    title: "Ажлын хугацаа хэтэрлээ",
    body: "Таны нэг ажлын хугацаа хэтэрсэн байна. Mixel To-Do апп руу орж шалгана уу.",
  },
  TASK_REVIEW: {
    title: "Ажил хянуулахаар ирлээ",
    body: "Таны оноосон ажил дууссан тул хянана уу. Mixel To-Do апп руу орж шалгана уу.",
  },
  TASK_RETURNED: {
    title: "Ажлыг дахин хийх шаардлагатай",
    body: "Таны дуусгасан ажлыг дахин хийлгэхээр буцаалаа. Mixel To-Do апп руу орж шалгана уу.",
  },
  REQUEST_NEW: {
    title: "Шинэ хүсэлт ирлээ",
    body: "Танд шийдвэрлэх шинэ хүсэлт ирлээ. Mixel To-Do апп руу орж шалгана уу.",
  },
  REQUEST_APPROVED: {
    title: "Хүсэлт зөвшөөрөгдлөө",
    body: "Таны илгээсэн хүсэлтийг зөвшөөрлөө. Mixel To-Do апп руу орж шалгана уу.",
  },
  REQUEST_REJECTED: {
    title: "Хүсэлт татгалзагдлаа",
    body: "Таны илгээсэн хүсэлтийг татгалзлаа. Mixel To-Do апп руу орж шалгана уу.",
  },
  TEST: {
    title: "Туршилтын мэдэгдэл",
    body: "Mixel To-Do-ийн туршилтын мэдэгдэл. Хариу өгөх шаардлагагүй.",
  },
} as const;

export type NotificationEvent = keyof typeof NOTIFICATION_TEMPLATES;

export const EVENT_LABELS: Record<NotificationEvent, string> = {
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
