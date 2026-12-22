"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/admin", label: "Timely" },
  { href: "/admin/employees", label: "Ажилтан" },
  { href: "/admin/departments", label: "Хэлтэс" },
  { href: "/admin/notifications", label: "Мэдэгдэл" },
  { href: "/admin/logs", label: "Алдаа" },
];

export function AdminTabs() {
  const p = usePathname();
  return (
    <div className="mb-4">
      <p className="mb-2 text-sm font-semibold text-muted-foreground">Системийн удирдлага</p>
      <nav aria-label="Системийн удирдлага" className="-mx-4 flex gap-2 no-scrollbar overflow-x-auto px-4 pb-1">
        {ITEMS.map((it) => {
          const active = it.href === "/admin" ? p === "/admin" : p.startsWith(it.href);
          return (
            <Link
              key={it.href}
              href={it.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold whitespace-nowrap",
                active ? "border-primary bg-primary text-white" : "border-border bg-white text-muted-foreground",
              )}
            >
              {it.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
