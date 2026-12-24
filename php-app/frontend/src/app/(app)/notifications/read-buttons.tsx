"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { markReadAction } from "@/app/actions/push";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/action-form";

export function MarkRead({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button type="button" disabled={pending} className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => start(async () => { await markReadAction(id); router.refresh(); })}>
      Уншсан болгох
    </button>
  );
}

export function MarkAllRead({ action }: { action: () => Promise<{ ok: boolean; message: string }> }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await action(); toast(r.message); router.refresh(); })}>
      Бүгдийг уншсан болгох
    </Button>
  );
}
