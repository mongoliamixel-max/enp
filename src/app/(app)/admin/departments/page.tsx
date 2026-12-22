import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { createDepartmentAction } from "@/app/actions/admin";
import { Card, SectionTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/alert";

export const generateMetadata = adminTitle("Хэлтэс");

export default async function DepartmentsPage() {
  await adminPage();
  const departments = await prisma.department.findMany({
    orderBy: { name: "asc" },
    include: {
      _count: { select: { employees: { where: { isActive: true } } } },
      managerScopes: { include: { employee: { select: { fullName: true, isActive: true } } } },
    },
  });
  return (
    <>
      <h1 className="mb-3 text-[22px] font-bold">Хэлтэс</h1>
      {departments.length ? (
        <Card className="divide-y divide-border">
          {departments.map((d) => {
            const managers = d.managerScopes.filter((s) => s.employee.isActive).map((s) => s.employee.fullName);
            return (
              <div key={d.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-semibold">{d.name}</p>
                  <span className="flex shrink-0 gap-1">
                    {d.timelyDivisionId !== null && <Badge variant="success">Timely</Badge>}
                    <Badge>{d._count.employees} ажилтан</Badge>
                  </span>
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">Менежер: {managers.length ? managers.join(", ") : "тохируулаагүй"}</p>
              </div>
            );
          })}
        </Card>
      ) : (
        <EmptyState title="Хэлтэс алга" text="Timely-с синк хийхэд хэлтсүүд автоматаар үүснэ." />
      )}
      <p className="mt-2 text-sm text-muted-foreground">Менежерийн хариуцах хэлтсийг ажилтны хуудаснаас тохируулна.</p>

      <SectionTitle>Хэлтэс нэмэх</SectionTitle>
      <Card className="p-4">
        <ActionForm action={createDepartmentAction} className="flex flex-col gap-3 sm:flex-row">
          <Input name="name" placeholder="Хэлтсийн нэр" required maxLength={120} aria-label="Хэлтсийн нэр" />
          <SubmitButton variant="outline" className="shrink-0">
            Нэмэх
          </SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
