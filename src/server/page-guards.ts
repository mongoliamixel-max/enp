import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getUser, requireUser } from "@/server/auth";
import { isAdmin } from "@/server/access";

/** For admin pages: non-admins get a plain "not found" (layouts are not re-run on client navigation). */
export async function adminPage() {
  const u = await requireUser();
  if (!isAdmin(u)) notFound();
  return u;
}

/** Page title for admin pages, shown only to administrators (others see a neutral title). */
export function adminTitle(title: string) {
  return async (): Promise<Metadata> => {
    const u = await getUser();
    return { title: u && isAdmin(u) ? title : "Хуудас олдсонгүй" };
  };
}