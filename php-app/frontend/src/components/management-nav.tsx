"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Logo } from "@/components/logo";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: IconName; exact?: boolean };

const ITEMS: Item[] = [
  { href: "/management", label: "Ерөнхий удирдлага", icon: "dashboard", exact: true },
  { href: "/management/tasks", label: "Ажлын удирдлага", icon: "tasks" },
  { href: "/management/employees", label: "Ажилтнууд", icon: "users" },
  { href: "/management/permissions", label: "Хандах эрх", icon: "shield" },
  { href: "/management/notifications", label: "Мэдэгдэл", icon: "bell", exact: false },
  { href: "/management/notifications/history", label: "Илгээсэн түүх", icon: "history" },
  { href: "/management/sales-analytics", label: "Борлуулалтын шинжилгээ", icon: "chart" },
  { href: "/management/audit-logs", label: "Үйлдлийн түүх", icon: "log" },
  { href: "/management/settings", label: "Системийн тохиргоо", icon: "settings" },
];
const TIMELY: Item = { href: "/management/timely", label: "Timely тохиргоо", icon: "link" };
// PHP version only: attendance compliance (local verified schedules).
const COMPLIANCE: Item = { href: "/management/compliance", label: "Ирцийн хяналт", icon: "check" };

function isActive(item: Item, p: string) {
  if (item.exact) return p === item.href;
  if (item.href === "/management/notifications") return p === item.href || (p.startsWith(item.href + "/") && !p.startsWith("/management/notifications/history"));
  return p === item.href || p.startsWith(item.href + "/");
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const p = usePathname();
  const link = (it: Item) => {
    const active = isActive(it, p);
    return (
      <Link
        key={it.href}
        href={it.href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn("flex min-h-11 lg:min-h-9 items-center gap-2 rounded-[var(--radius-md)] px-3 text-sm font-semibold", active ? "bg-primary-soft text-primary" : "text-foreground hover:bg-muted")}
      >
        <Icon name={it.icon} />
        {it.label}
      </Link>
    );
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-0.5 overflow-y-auto px-3">{ITEMS.map(link)}</div>
      <div className="space-y-0.5 border-t border-border px-3 pt-3">
        {link(TIMELY)}
        {link(COMPLIANCE)}
        <Link href="/" onClick={onNavigate} className="flex min-h-11 lg:min-h-9 items-center gap-2 rounded-[var(--radius-md)] px-3 text-sm text-muted-foreground hover:bg-muted">
          <Icon name="back" />
          Ажлын апп руу буцах
        </Link>
      </div>
    </div>
  );
}

/** Desktop sidebar content. */
export function ManagementSidebar() {
  return (
    <nav aria-label="Удирдлагын цэс" className="h-full">
      <NavList />
    </nav>
  );
}

/** Phone: hamburger button + accessible navigation drawer (native modal dialog). */
export function ManagementMobileNav() {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const p = usePathname();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => setOpen(false), [p]);
  const current = [...ITEMS, TIMELY, COMPLIANCE].find((it) => isActive(it, p));
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted" aria-label="Удирдлагын цэс нээх" aria-expanded={open}>
        <Icon name="menu" size={24} />
      </button>
      <span className="truncate text-[17px] font-bold">{current?.label ?? "Удирдлага"}</span>
      <dialog
        ref={ref}
        className="drawer nav-drawer"
        aria-label="Удирдлагын цэс"
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === ref.current) setOpen(false);
        }}
      >
        <nav aria-label="Удирдлагын цэс" className="flex h-full flex-col pt-safe pb-safe">
          <div className="flex h-16 items-center justify-between px-4">
            <Logo height={28} />
            <button type="button" onClick={() => setOpen(false)} className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted" aria-label="Цэс хаах">
              <Icon name="close" />
            </button>
          </div>
          <div className="min-h-0 flex-1 pb-3">
            <NavList onNavigate={() => setOpen(false)} />
          </div>
        </nav>
      </dialog>
    </>
  );
}
