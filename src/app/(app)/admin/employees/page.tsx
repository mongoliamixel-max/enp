import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/alert";

export const generateMetadata = adminTitle("Ажилтнууд");

const FILTERS = [
  { key: "all", label: "Бүгд" },
  { key: "pending", label: "Идэвхжүүлээгүй" },
  { key: "active", label: "Идэвхтэй" },
  { key: "disabled", label: "Хаагдсан" },
] as const;

export default async function AdminEmployeesPage({ searchParams }: { searchParams: Promise<{ q?: string; f?: string }> }) {
  await adminPage();
  const sp = await searchParams;
  const f = FILTERS.find((x) => x.key === sp.f)?.key ?? "all";
  const q = (sp.q ?? "").trim().slice(0, 60);
  const where: Prisma.EmployeeWhereInput = {};
  if (f === "pending") Object.assign(where, { isActive: true, passwordHash: null });
  if (f === "active") Object.assign(where, { isActive: true, passwordHash: { not: null } });
  if (f === "disabled") where.isActive = false;
  if (q) where.OR = [{ fullName: { contains: q } }, { position: { contains: q } }, { department: { name: { contains: q } } }];
  const rows = await prisma.employee.findMany({
    where,
    include: { department: true, roles: { include: { role: true } } },
    orderBy: [{ isActive: "desc" }, { fullName: "asc" }],
    take: 300,
  });
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold">Ажилтнууд</h1>
        <LinkButton href="/admin/employees/new" size="sm" variant="outline">
          + Гараар нэмэх
        </LinkButton>
      </div>
      <form className="mb-3" role="search">
        <input type="hidden" name="f" value={f} />
        <Input type="search" name="q" defaultValue={q} placeholder="Нэр, хэлтэс, албан тушаалаар хайх" aria-label="Хайх" />
      </form>
      <div className="mb-3 flex gap-2 no-scrollbar overflow-x-auto pb-1">
        {FILTERS.map((x) => (
          <Link
            key={x.key}
            href={`/admin/employees?f=${x.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
            className={`inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold whitespace-nowrap ${x.key === f ? "border-primary bg-primary-soft text-primary" : "border-border bg-white text-muted-foreground"}`}
          >
            {x.label}
          </Link>
        ))}
      </div>
      {rows.length ? (
        <Card className="divide-y divide-border">
          {rows.map((e) => {
            const roles = e.roles.map((r) => r.role.code);
            return (
              <Link key={e.id} href={`/admin/employees/${e.id}`} className="flex min-h-16 items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <span className="block font-semibold">{e.fullName}</span>
                  <span className="block truncate text-sm text-muted-foreground">{[e.department?.name, e.position].filter(Boolean).join(" · ") || "—"}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {!e.isActive ? (
                    <Badge variant="outline">Хаагдсан</Badge>
                  ) : !e.passwordHash ? (
                    <Badge variant="warning">Идэвхжүүлээгүй</Badge>
                  ) : (
                    <Badge variant="success">Идэвхтэй</Badge>
                  )}
                  {roles.includes("SYSTEM_ADMIN") ? <Badge variant="primary">Админ</Badge> : roles.includes("MANAGER") ? <Badge variant="primary">Менежер</Badge> : null}
                  {e.dataSource === "MOCK" && <Badge variant="outline">Туршилт</Badge>}
                </span>
              </Link>
            );
          })}
        </Card>
      ) : (
        <EmptyState title="Ажилтан олдсонгүй" text="Timely-с синк хийх эсвэл гараар нэмнэ үү." />
      )}
    </>
  );
}
