// SSRF / mutation guard for every BTGT request. Only HTTPS requests to an
// approved host and to known READ-ONLY paths are allowed; anything that looks
// like a state-changing operation is refused even if a page links to it.
import { btgtEnv } from "@/server/btgt/config";

export class BtgtUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BtgtUrlError";
  }
}

/** Verified read-only routes (case-insensitive prefix match on the path). */
export const CUSTOMER_ORDERS_PATH = "/index.php/home/index/OrderListShop2/0/0";
export const READ_ONLY_PATHS = [
  "/index.php/home/index/closedorderlist",
  "/index.php/home/index/shopclosedorderlist/",
  "/index.php/shop/index/vieworder/",
];

/** Words that indicate a mutation. A path containing any of these is never requested. */
const FORBIDDEN = /(lock|unlock|delete|remove|edit|update|save|insert|cancel|approve|close(?!dorder)|logout|signout|exit)/i;

/** True when a path contains a word that indicates a state-changing operation. */
export function looksLikeMutation(path: string): boolean {
  return FORBIDDEN.test(path.toLowerCase().replace(/closedorderlist/g, ""));
}

export function isAllowedHost(host: string, env = btgtEnv()): boolean {
  return env.allowedHosts.includes(host.toLowerCase());
}

/**
 * Resolve a link found in a BTGT page (relative or absolute) and validate it.
 * `purpose: "read"` = data pages; `"login"` = the configured login form and
 * its action; `"explore"` = read pages + admin-verified study pages (GET only). Throws BtgtUrlError for anything else.
 */
export function safeUrl(href: string, purpose: "read" | "login" | "explore" = "read", env = btgtEnv()): URL {
  let u: URL;
  try {
    u = new URL(href.trim(), env.baseUrl + "/");
  } catch {
    throw new BtgtUrlError("Буруу хаяг");
  }
  if (u.protocol !== "https:") throw new BtgtUrlError("Зөвхөн HTTPS хаяг зөвшөөрнө");
  if (!isAllowedHost(u.hostname, env)) throw new BtgtUrlError("Зөвшөөрөгдөөгүй сервер");
  if (u.username || u.password) throw new BtgtUrlError("Хаягт нэвтрэх мэдээлэл байж болохгүй");
  if (u.port && u.port !== "443") throw new BtgtUrlError("Зөвшөөрөгдөөгүй порт");
  const path = decodeURIComponent(u.pathname).toLowerCase();
  if (path.includes("..")) throw new BtgtUrlError("Буруу зам");
  u.hash = "";
  if (purpose === "login") {
    if (u.hostname !== "app.gps.mn") throw new BtgtUrlError("Зөвшөөрөгдөөгүй сервер");
    if (FORBIDDEN.test(path)) throw new BtgtUrlError("Зөвшөөрөгдөөгүй үйлдэл");
    return u;
  }
  // Feasibility study ("explore", GET only — see http.ts): the verified read
  // paths below plus EXACT admin-verified paths from BTGT_EXPLORER_PAGES.
  if (purpose === "explore" && !u.search && env.explorerPages.includes(path)) {
    if (looksLikeMutation(path)) throw new BtgtUrlError("Зөвшөөрөгдөөгүй үйлдэл");
    return u;
  }
  if (u.origin === "https://app.gps.mn" && u.pathname === CUSTOMER_ORDERS_PATH && !u.search) return u;
  if (!READ_ONLY_PATHS.some((p) => path.startsWith(p))) throw new BtgtUrlError("Зөвхөн унших зөвшөөрөгдсөн хуудас биш");
  if (FORBIDDEN.test(path.replace(/closedorderlist/g, ""))) throw new BtgtUrlError("Зөвшөөрөгдөөгүй үйлдэл");
  return u;
}

/** Path + query of a validated URL (what is stored in the database). */
export function storedPath(u: URL): string {
  return u.pathname + u.search;
}

/** Validate a link and return its stored form, or null if it is not an allowed read-only page. */
export function toStoredPath(href: string | undefined | null, env = btgtEnv()): string | null {
  if (!href || /^(javascript|data|mailto):/i.test(href.trim())) return null;
  try {
    return storedPath(safeUrl(href, "read", env));
  } catch {
    return null;
  }
}
