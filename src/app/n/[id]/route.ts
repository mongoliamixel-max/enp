// Notification deep link: /n/<inbox id>. Opened by a Web Push tap (service
// worker) and by the in-app inbox. Signed out -> login, then back here
// (validated ?next=). Someone else's or a missing notification -> the
// generic list (nothing about the record is revealed). Opening a notification
// only marks it read/clicked — it never approves, completes or changes a
// business record; the destination page does its own permission checks.
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/auth";
import { safeAppPath } from "@/lib/notify-links";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(); // redirects to /login?next=/n/<id> or to the forced password page
  const { id } = await params;
  const to = (path: string) => {
    const res = NextResponse.redirect(new URL(path, req.nextUrl.origin), 303);
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  };
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return to("/notifications?missing=1");
  const item = await prisma.inboxNotification.findFirst({ where: { id, employeeId: user.id }, select: { id: true, link: true, readAt: true } });
  if (!item) return to("/notifications?missing=1");
  const now = new Date();
  await prisma.inboxNotification.update({ where: { id: item.id }, data: { clickedAt: now, ...(item.readAt ? {} : { readAt: now }) } });
  return to(safeAppPath(item.link) ?? "/notifications");
}
