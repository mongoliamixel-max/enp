// src/app/(app)/account/password/page.tsx — the only page usable while an
// administrator-forced password change is pending (the API enforces it too).
import { changePasswordAction, logoutAction } from "@/app/actions/auth";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Button, LinkButton } from "@/components/ui/button";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { useSession } from "@/session";
import { useTitle } from "@/pages/page-kit";

export default function PasswordPage() {
  useTitle("Нууц үг солих");
  const { user } = useSession();
  return (
    <>
      <PageHeader title="Нууц үг солих" />
      {user?.mustChangePassword && (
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
