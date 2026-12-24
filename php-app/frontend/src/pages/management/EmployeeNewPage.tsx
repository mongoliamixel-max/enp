// src/app/management/employees/new/page.tsx
import { createEmployeeAction } from "@/app/actions/admin";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui/input";
import { useApi } from "@/api/use-api";
import { Page, useTitle } from "@/pages/page-kit";

export default function EmployeeNewPage() {
  useTitle("Ажилтан нэмэх");
  const state = useApi<{ departments: { id: string; name: string }[] }>("/api/management/departments", { revive: false });
  return (
    <Page state={state}>
      {({ departments }) => (
        <div className="max-w-2xl">
          <PageHeader title="Ажилтан гараар нэмэх" back="/management/employees" />
          <Alert className="mb-4">
            Ихэнх ажилтан Timely-с автоматаар нэмэгдэнэ. Гараар нэмэх нь зөвхөн техникийн админ гэх мэт Timely-д байхгүй хүнд зориулагдсан. Шинэ бүртгэл идэвхжүүлэх кодоор нээгдэнэ.
          </Alert>
          <Card className="p-4">
            <ActionForm action={createEmployeeAction} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Овог" htmlFor="lastName">
                  <Input id="lastName" name="lastName" maxLength={60} />
                </Field>
                <Field label="Нэр" htmlFor="firstName">
                  <Input id="firstName" name="firstName" required maxLength={60} />
                </Field>
              </div>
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
              <Field label="Утас (заавал биш)" htmlFor="phone" hint="Зөвхөн нэвтрэх нэрийн санал болгоход ашиглана. Жагсаалтад харагдахгүй.">
                <Input id="phone" name="phone" inputMode="tel" maxLength={20} />
              </Field>
              <SubmitButton className="w-full">Нэмэх</SubmitButton>
            </ActionForm>
          </Card>
        </div>
      )}
    </Page>
  );
}
