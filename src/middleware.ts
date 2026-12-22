import { NextResponse, type NextRequest } from "next/server";

// Cheap edge check only: no cookie => login page. The session itself is fully
// validated on the server for every page and action (getUser / requireUser).
export function middleware(req: NextRequest) {
  if (!req.cookies.get("mixel_session")) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!login|activate|api/cron|_next/|icons/|brand/|manifest.webmanifest|sw.js|offline.html|favicon.ico|robots.txt).*)"],
};
