"use server";
// Administrative password reset actions (see src/server/password-admin.ts).
// Passwords are never logged, returned or put into notifications.
import type { ActionState } from "@/lib/action-state";
import { guardMutation, requireUser } from "@/server/auth";
import { adminResetPassword, setAdminResetRight } from "@/server/password-admin";
import { run, str } from "@/app/actions/run";

export async function resetPasswordAction(employeeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const actor = await requireUser();
    guardMutation(actor);
    const r = await adminResetPassword(actor, {
      targetId: employeeId,
      password: str(fd, "password"),
      confirm: str(fd, "confirm"),
      mustChange: fd.get("mustChange") === "on",
      actorPassword: str(fd, "actorPassword"),
    });
    return `Нууц үг солигдлоо. ${r.sessionsRevoked} төхөөрөмжөөс гаргалаа.${r.mustChange ? " Ажилтан дараа нэвтрэхдээ шинэ нууц үг сонгоно." : ""} Шинэ нууц үгийг ажилтанд биечлэн эсвэл найдвартай сувгаар өгнө үү.`;
  }, ["/management"]);
}

export async function adminResetRightAction(employeeId: string, value: boolean, _: ActionState): Promise<ActionState> {
  return run(async () => {
    const actor = await requireUser();
    guardMutation(actor);
    await setAdminResetRight(actor, employeeId, value);
    return value ? "Админы нууц үг солих эрх олголоо." : "Эрхийг хаслаа.";
  }, ["/management"]);
}
