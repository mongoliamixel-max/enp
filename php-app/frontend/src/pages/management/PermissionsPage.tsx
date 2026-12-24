// src/app/management/permissions/page.tsx
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Card, SectionTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/alert";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

const MATRIX: { what: string; employee: boolean; manager: boolean; admin: boolean }[] = [
  { what: "Өөрт оноосон ажлыг харах, төлөв солих", employee: true, manager: true, admin: true },
  { what: "Ажлын хүсэлт илгээх", employee: true, manager: true, admin: true },
  { what: "Хариуцах хэлтэс / харьяа ажилтанд ажил өгөх", employee: false, manager: true, admin: false },
  { what: "Хүсэлт шийдвэрлэх (өөрт ирсэн)", employee: false, manager: true, admin: false },
  { what: "Удирдлагын хэсэг (/management)", employee: false, manager: false, admin: true },
  { what: "Ажилтны эрх, хандалт, Timely тохиргоо", employee: false, manager: false, admin: true },
  { what: "Мэдэгдэл илгээх, товлох", employee: false, manager: false, admin: true },
];

type Data = {
  people: { id: string; fullName: string; position: string | null; roles: string[]; scopes: string[]; reports: number }[];
  departments: { id: string; name: string; employees: number; managers: string[] }[];
};

export default function PermissionsPage() {
  useTitle("Хандах эрх");
  const state = useApi<Data>("/api/management/permissions", { revive: false });
  const yes = <span className="font-bold text-success" aria-label="Тийм">✓</span>;
  const no = <span className="text-muted-foreground" aria-label="Үгүй">—</span>;

  return (
    <Page state={state}>
      {({ people, departments }) => (
        <>
          <PageHeader title="Хандах эрх" subtitle="Эрх тус бүрийг сервер талд шалгадаг. Эрхийг ажилтны хуудаснаас өөрчилнө." />

          <SectionTitle>Эрхийн тайлбар</SectionTitle>
          <Table>
            <THead>
              <TR>
                <TH>Үйлдэл</TH>
                <TH className="text-center">Ажилтан</TH>
                <TH className="text-center">Менежер</TH>
                <TH className="text-center">Системийн админ</TH>
              </TR>
            </THead>
            <TBody>
              {MATRIX.map((m) => (
                <TR key={m.what}>
                  <TD>{m.what}</TD>
                  <TD className="text-center">{m.employee ? yes : no}</TD>
                  <TD className="text-center">{m.manager ? yes : no}</TD>
                  <TD className="text-center">{m.admin ? yes : no}</TD>
                </TR>
              ))}
            </TBody>
          </Table>

          <SectionTitle count={people.length}>Менежер ба админууд</SectionTitle>
          {people.length ? (
            <Card className="divide-y divide-border">
              {people.map((p) => {
                const roles = p.roles;
                return (
                  <Link key={p.id} href={`/management/employees/${p.id}`} className="flex flex-col gap-1 px-3 py-2 hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between">
                    <span className="min-w-0">
                      <span className="block font-semibold">{p.fullName}</span>
                      <span className="block text-[13px] text-muted-foreground">
                        {roles.includes("MANAGER") ? `Хэлтэс: ${p.scopes.join(", ") || "тохируулаагүй"} · Шууд харьяа: ${p.reports}` : p.position ?? ""}
                      </span>
                    </span>
                    <span className="flex gap-1">
                      {roles.includes("SYSTEM_ADMIN") && <Badge variant="primary">Админ</Badge>}
                      {roles.includes("MANAGER") && <Badge variant="primary">Менежер</Badge>}
                    </span>
                  </Link>
                );
              })}
            </Card>
          ) : (
            <EmptyState title="Менежер, админ алга" />
          )}

          <SectionTitle count={departments.length}>Хэлтэс ба хариуцсан менежер</SectionTitle>
          <Table>
            <THead>
              <TR>
                <TH>Хэлтэс</TH>
                <TH>Ажилтан</TH>
                <TH>Менежер</TH>
              </TR>
            </THead>
            <TBody>
              {departments.map((d) => (
                <TR key={d.id}>
                  <TD className="font-semibold">{d.name}</TD>
                  <TD>{d.employees}</TD>
                  <TD>{d.managers.length ? d.managers.join(", ") : <span className="text-warning">Тохируулаагүй</span>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </>
      )}
    </Page>
  );
}
