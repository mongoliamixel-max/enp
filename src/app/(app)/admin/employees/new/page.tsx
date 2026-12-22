import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { createEmployeeAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui/input";

export const generateMetadata = adminTitle("Ажилтан нэмэх");

export default async function NewEmployeePage() {
  await adminPage();
  const departments = await prisma.department.findMany({ orderBy: { name: "asc" } });
  return (
    <>
      <PageHeader title="Ажилтан нэмэх" back="/admin/employees" />
      <Alert className="mb-4">Ихэнх тохиолдолд ажилтныг Timely-с синк хийж нэмнэ. Утасны дугаар таарвал синк хийх үед энэ бүртгэлтэй автоматаар холбогдоно.</Alert>
      <ActionForm action={createEmployeeAction} className="space-y-4">
        <Field label="Овог" htmlFor="lastName">
          <Input id="lastName" name="lastName" maxLength={60} />
        </Field>
        <Field label="Нэр" htmlFor="firstName">
          <Input id="firstName" name="firstName" required maxLength={60} />
        </Field>
        <Field label="Утасны дугаар" htmlFor="phone" hint="Нэвтрэх нэрийн санал болгоход ашиглана.">
          <Input id="phone" name="phone" type="tel" inputMode="tel" maxLength={20} />
        </Field>
        <Field label="Албан тушаал" htmlFor="position">
          <Input id="position" name="position" maxLength={120} />
        </Field>
        <Field label="Хэлтэс" htmlFor="departmentId">
          <Select id="departmentId" name="departmentId" defaultValue="">
            <option value="">— Сонгоогүй —</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <SubmitButton className="w-full">Хадгалах</SubmitButton>
      </ActionForm>
    </>
  );
}
