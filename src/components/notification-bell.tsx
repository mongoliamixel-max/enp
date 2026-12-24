"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Icon } from "@/components/icons";

/** Bell with unread count; also updates the installed app's icon badge where the browser supports it. */
export function NotificationBell({ unread }: { unread: number }) {
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (!nav.setAppBadge) return; // unsupported: no claim of badge support
    (unread > 0 ? nav.setAppBadge(unread) : nav.clearAppBadge?.())?.catch(() => {});
  }, [unread]);
  return (
    <Link href="/notifications" aria-label={unread ? `Мэдэгдэл, ${unread} уншаагүй` : "Мэдэгдэл"} className="relative inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted">
      <Icon name="bell" />
      {unread > 0 && (
        <span className="absolute right-1 top-1 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] font-bold leading-5 text-white">{unread > 99 ? "99+" : unread}</span>
      )}
    </Link>
  );
}
