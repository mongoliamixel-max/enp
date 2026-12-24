import { NextResponse, type NextRequest } from "next/server";
import { safeAppPath } from "@/lib/notify-links";

// Cheap edge check only: no cookie => login page (keeping a validated return
// path, e.g. a notification deep link). The session itself is fully validated
// on the server for every page and action (getUser / requireUser).
// Also sets x-mixel-path (used by the server-side forced-password-change
// gate); a client-supplied header with that name is always overwritten.
const PUBLIC = /^\/(login|activate)(\/|$)/;

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (!PUBLIC.test(path) && !req.cookies.get("mixel_session")) {
    const url = req.nextUrl.clone();
    const next = req.method === "GET" ? safeAppPath(path + req.nextUrl.search) : null;
    url.pathname = "/login";
    url.search = next && next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
    return NextResponse.redirect(url);
  }
  const headers = new Headers(req.headers);
  headers.set("x-mixel-path", path);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/|icons/|brand/|manifest.webmanifest|sw.js|offline.html|favicon.ico|robots.txt).*)"],
};
