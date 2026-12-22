"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ICONS: Record<string, React.ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  tasks: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17" />
    </>
  ),
  requests: (
    <>
      <path d="M4 4h16v12H8l-4 4z" />
      <path d="M8 9h8M8 12h5" />
    </>
  ),
  account: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
    </>
  ),
};

const ITEMS = [
  { href: "/", label: "Нүүр", icon: "home", match: (p: string) => p === "/" },
  { href: "/tasks", label: "Ажлууд", icon: "tasks", match: (p: string) => p.startsWith("/tasks") },
  { href: "/requests", label: "Хүсэлт", icon: "requests", match: (p: string) => p.startsWith("/requests") },
  { href: "/account", label: "Бүртгэл", icon: "account", match: (p: string) => p.startsWith("/account") || p.startsWith("/admin") },
];

export function BottomNav({ badges }: { badges: { requests: number } }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Үндсэн цэс" className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-white pb-safe">
      <ul className="mx-auto flex max-w-2xl">
        {ITEMS.map((it) => {
          const active = it.match(pathname);
          const badge = it.icon === "requests" ? badges.requests : 0;
          return (
            <li key={it.href} className="flex-1">
              <Link
                href={it.href}
                aria-current={active ? "page" : undefined}
                className={cn("flex min-h-16 flex-col items-center justify-center gap-0.5 text-[13px] font-semibold", active ? "text-primary" : "text-muted-foreground")}
              >
                <span className="relative">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    {ICONS[it.icon]}
                  </svg>
                  {badge > 0 && (
                    <span className="absolute -right-2.5 -top-1.5 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] leading-5 text-white" aria-label={`${badge} шинэ`}>
                      {badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </span>
                {it.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
