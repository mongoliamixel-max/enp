import { Tabs } from "@/components/ui/tabs";

export type CenterTab = "compose" | "auto" | "scheduled" | "templates" | "devices" | "history";

/** Notification Center sections (one management area for Timely and Web Push). */
export function CenterTabs({ active }: { active: CenterTab }) {
  return (
    <Tabs
      label="Notification Center"
      active={active}
      items={[
        { key: "compose", label: "Мэдэгдэл үүсгэх", href: "/management/notifications/new" },
        { key: "auto", label: "Автомат мэдэгдэл", href: "/management/notifications/rules" },
        { key: "scheduled", label: "Товлосон мэдэгдэл", href: "/management/notifications" },
        { key: "templates", label: "Мэдэгдлийн загвар", href: "/management/notifications/rules?view=templates" },
        { key: "devices", label: "Төхөөрөмжийн бүртгэл", href: "/management/notifications/devices" },
        { key: "history", label: "Илгээсэн түүх", href: "/management/notifications/history" },
      ]}
    />
  );
}
