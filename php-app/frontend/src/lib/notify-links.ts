// In-app destinations for notifications and the post-login return path.
// Safe for client and server. Only RELATIVE paths of known application routes
// are ever accepted, so a notification or a ?next= value can never redirect
// to another site (no open redirect, no javascript:/data: URLs).

export const CHANNELS = ["TIMELY", "WEB_PUSH", "BOTH"] as const;
export type Channel = (typeof CHANNELS)[number];
export const isChannel = (v: string): v is Channel => (CHANNELS as readonly string[]).includes(v);

export const CHANNEL_LABELS: Record<Channel, string> = {
  TIMELY: "Timely мэдэгдэл",
  WEB_PUSH: "Mixel Web Push",
  BOTH: "Хоёулаа (Timely + Web Push)",
};

/** Route prefixes a notification / login return may open (actual Next.js routes). */
const ROUTES: RegExp[] = [
  /^\/$/,
  /^\/tasks$/,
  /^\/tasks\/[A-Za-z0-9-]{1,64}$/,
  /^\/requests$/,
  /^\/notifications$/,
  /^\/account$/,
  /^\/account\/password$/,
  /^\/n\/[A-Za-z0-9-]{1,64}$/,
  /^\/management(\/[A-Za-z0-9/_-]{0,120})?$/,
];

const QUERY_OK = /^[A-Za-z0-9_=&%.-]{0,200}$/;

/**
 * A validated relative path ("/tasks/abc?x=1") or null. Rejects absolute and
 * protocol-relative URLs, backslashes, control characters, encoded slashes
 * and anything that is not a known route.
 */
export function safeAppPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (!v.startsWith("/") || v.startsWith("//") || v.length > 300) return null;
  if (/[\\\s\u0000-\u001f\u007f]/.test(v) || /%2f|%5c|%00/i.test(v)) return null;
  const [pathAndQuery, hash] = v.split("#", 2);
  if (hash !== undefined && !/^[A-Za-z0-9_-]{0,64}$/.test(hash)) return null;
  const [path, query = ""] = pathAndQuery.split("?", 2);
  if (!ROUTES.some((r) => r.test(path))) return null;
  if (!QUERY_OK.test(query)) return null;
  return path + (query ? `?${query}` : "") + (hash ? `#${hash}` : "");
}

/** Post-login return target: a safe path that is not the login/activation page itself. */
export function safeNext(raw: string | null | undefined): string {
  const p = safeAppPath(raw);
  return p ?? "/";
}

/** Default destination of an event notification (only real routes). */
export function linkFor(event: string, entityType?: string | null, entityId?: string | null): string {
  const id = entityId && /^[A-Za-z0-9-]{1,64}$/.test(entityId) ? entityId : null;
  if (entityType === "TASK") return id ? `/tasks/${id}` : "/tasks";
  if (entityType === "REQUEST") {
    // There is no request detail route: approvers open their inbox tab, requesters "Миний".
    return event === "REQUEST_NEW" ? "/requests?tab=inbox" : "/requests?tab=mine";
  }
  if (event.startsWith("ATTENDANCE")) return "/notifications";
  return "/notifications";
}

/** Destinations an administrator can pick for a manual / scheduled notification. */
export const DESTINATIONS: { value: string; label: string }[] = [
  { value: "", label: "Мэдэгдлийн жагсаалт (анхдагч)" },
  { value: "/", label: "Нүүр хуудас" },
  { value: "/tasks", label: "Миний ажлууд" },
  { value: "/requests", label: "Хүсэлтүүд" },
  { value: "/requests?tab=inbox", label: "Шийдвэрлэх хүсэлт (менежер)" },
  { value: "/account", label: "Миний бүртгэл" },
];

export const CATEGORIES: { value: string; label: string }[] = [
  { value: "GENERAL_ANNOUNCEMENT", label: "Ерөнхий мэдээлэл" },
  { value: "ATTENDANCE_REMINDER", label: "Ирцийн сануулга" },
  { value: "TASK", label: "Ажил" },
  { value: "REQUEST", label: "Хүсэлт" },
];
