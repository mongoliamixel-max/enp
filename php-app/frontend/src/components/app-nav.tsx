"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";
import { logoutAction } from "@/app/actions/auth";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: IconName; match: (p: string) => boolean; badge?: number };

const MAIN: Item[] = [
  { href: "/", label: "Нүүр", icon: "home", match: (p) => p === "/" },
  { href: "/tasks", label: "Ажлууд", icon: "tasks", match: (p) => p.startsWith("/tasks") },
  { href: "/requests", label: "Хүсэлт", icon: "requests", match: (p) => p.startsWith("/requests") },
  { href: "/account", label: "Бүртгэл", icon: "account", match: (p) => p.startsWith("/account") },
];

/** Desktop left sidebar of the employee application (hidden below lg). */
export function AppSidebar({ requests, admin, userName, userDetail }: { requests: number; admin: boolean; userName: string; userDetail: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Үндсэн цэс" className="flex h-full flex-col">
      <ul className="flex-1 space-y-1 px-3">
        {MAIN.map((it) => {
          const active = it.match(pathname);
          const badge = it.icon === "requests" ? requests : 0;
          return (
            <li key={it.href}>
              <Link
                href={it.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-[var(--radius-md)] px-3 text-[15px] font-semibold",
                  active ? "bg-primary-soft text-primary" : "text-foreground hover:bg-muted",
                )}
              >
                <Icon name={it.icon} />
                <span className="flex-1">{it.label}</span>
                {badge > 0 && <span className="rounded-full bg-primary px-2 text-[12px] leading-5 text-white">{badge > 99 ? "99+" : badge}</span>}
              </Link>
            </li>
          );
        })}
        {admin && (
          <li className="pt-3">
            <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Удирдлага</p>
            <Link href="/management" className="flex min-h-11 items-center gap-3 rounded-[var(--radius-md)] px-3 text-[15px] font-semibold text-foreground hover:bg-muted">
              <Icon name="dashboard" />
              Системийн удирдлага
            </Link>
          </li>
        )}
      </ul>
      <UserMenu name={userName} detail={userDetail} />
    </nav>
  );
}

/** Profile menu (name, account, sign out). Sign-out clears the session server-side. */
export function UserMenu({ name, detail }: { name: string; detail: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
  return (
    <details className="group relative border-t border-border p-3">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-[var(--radius-md)] px-2 hover:bg-muted [&::-webkit-details-marker]:hidden">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-white" aria-hidden>
          {initials || "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{name}</span>
          {detail && <span className="block truncate text-sm text-muted-foreground">{detail}</span>}
        </span>
        <Icon name="chevronDown" className="text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="absolute bottom-full left-3 right-3 mb-1 rounded-[var(--radius-md)] border border-border bg-white p-1 shadow-lg">
        <Link href="/account" className="flex min-h-11 items-center gap-2 rounded-md px-3 text-[15px] hover:bg-muted">
          <Icon name="account" size={18} /> Миний бүртгэл
        </Link>
        <form action={logoutAction}>
          <button type="submit" className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-[15px] text-destructive hover:bg-destructive-soft">
            <Icon name="logout" size={18} /> Гарах
          </button>
        </form>
      </div>
    </details>
  );
}
