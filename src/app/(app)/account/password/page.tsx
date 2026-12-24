import { requireUser } from "@/server/auth";
import { changePasswordAction, logoutAction } from "@/app/actions/auth";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Button, LinkButton } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";

export const metadata = { title: "Нууц үг солих" };

// The only page available while an administrator-forced password change is
// pending (enforced in src/server/auth.ts for pages, actions and API routes).
export default async function PasswordPage() {
  const user = await requireUser();
  return (
    <>
      <PageHeader title="Нууц үг солих" />
      {user.mustChangePassword && (
        <Alert variant="warning" className="mb-4">
          Админ таны нууц үгийг шинэчилсэн. Үргэлжлүүлэхийн тулд өөрийн шинэ нууц үгийг сонгоно уу. «Одоогийн нууц үг» талбарт админаас авсан түр нууц үгийг бичнэ.
        </Alert>
      )}
      <Card className="p-4">
        <ActionForm action={changePasswordAction} className="space-y-4" showSuccessInline>
          <Field label="Одоогийн (түр) нууц үг" htmlFor="current">
            <Input id="current" name="current" type="password" autoComplete="current-password" required />
          </Field>
          <Field label="Шинэ нууц үг" htmlFor="password" hint="Дор хаяж 8 тэмдэгт, зөвхөн тоо биш.">
            <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          </Field>
          <Field label="Шинэ нууц үг давтах" htmlFor="confirm">
            <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
          </Field>
          <SubmitButton className="w-full">Хадгалах</SubmitButton>
        </ActionForm>
      </Card>
      <div className="mt-4 flex flex-col gap-2">
        <LinkButton href="/" variant="outline">Нүүр хуудас руу (солисны дараа)</LinkButton>
        <form action={logoutAction}>
          <Button type="submit" variant="ghost" className="w-full text-destructive">Гарах</Button>
        </form>
      </div>
    </>
  );
}
