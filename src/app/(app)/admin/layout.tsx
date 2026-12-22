import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth";
import { isAdmin } from "@/server/access";
import { audit } from "@/server/audit";
import { AdminTabs } from "./admin-tabs";

// Technical administration: SYSTEM_ADMIN only (every action re-checks too).
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (!isAdmin(user)) {
    await audit(user.id, "ACCESS_DENIED", "PAGE", "/admin");
    notFound();
  }
  return (
    <>
      <AdminTabs />
      {children}
    </>
  );
}
