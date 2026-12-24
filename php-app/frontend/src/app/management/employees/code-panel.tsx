"use client";
import { useActionState, useState } from "react";
import type { CodeState } from "@/app/actions/admin";
import { SubmitButton } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export type CodeKind = "timely" | "activate" | "reset";

/** Step-by-step instructions for the employee, by how they sign in. */
function steps(kind: CodeKind, code: string, appUrl: string, login: string | null): string[] {
  if (kind === "timely") {
    return [
      `${appUrl}/login хаягийг утас эсвэл компьютероосоо нээнэ.`,
      `«Утасны дугаар» талбарт Timely-д бүртгэлтэй дугаараа${login ? ` (${login})` : ""} бичнэ.`,
      `«Нууц үг» талбарт түр нууц үг ${code}-г бичээд «Нэвтрэх» дарна.`,
      "Өөрийн шинэ нууц үгийг (8+ тэмдэгт, зөвхөн тоо биш) хоёр удаа бичиж хадгална.",
      "Дараагийн удаа утасны дугаар болон шинэ нууц үгээрээ нэвтэрнэ.",
    ];
  }
  if (kind === "reset") {
    return [
      `${appUrl}/activate хаягийг нээнэ (эсвэл нэвтрэх хуудсан дээрх «Идэвхжүүлэх кодоор бүртгүүлэх»).`,
      `Код ${code}-г бичнэ.`,
      "Шинэ нууц үгээ (8+ тэмдэгт, зөвхөн тоо биш) хоёр удаа бичиж хадгална.",
      `Дараа нь${login ? ` нэвтрэх нэр ${login} болон` : ""} шинэ нууц үгээрээ нэвтэрнэ.`,
    ];
  }
  return [
    `${appUrl}/activate хаягийг нээнэ (эсвэл нэвтрэх хуудсан дээрх «Идэвхжүүлэх кодоор бүртгүүлэх»).`,
    `Код ${code}-г бичнэ.`,
    "Нэвтрэх нэрээ сонгоно (утасны дугаар эсвэл латин үсэг, тоо).",
    "Нууц үгээ (8+ тэмдэгт, зөвхөн тоо биш) хоёр удаа бичиж хадгална.",
    "Дараагийн удаа сонгосон нэвтрэх нэр, нууц үгээрээ нэвтэрнэ.",
  ];
}

/** Issues a single-use activation / reset code and shows it ONCE, with instructions to pass on. */
export function CodePanel({ action, label, appUrl, kind, login = null }: { action: (s: CodeState) => Promise<CodeState>; label: string; appUrl: string; kind: CodeKind; login?: string | null }) {
  const [state, formAction] = useActionState(action, null);
  const [copied, setCopied] = useState(false);
  const list = state?.ok && state.code ? steps(kind, state.code, appUrl, login) : [];
  const message = state?.code
    ? `Mixel To-Do апп руу нэвтрэх заавар:\n${list.map((s, i) => `${i + 1}. ${s}`).join("\n")}\nКод нэг удаа, 72 цагийн дотор хүчинтэй. Хэнд ч бүү дамжуулаарай.`
    : "";
  return (
    <form action={formAction} className="space-y-3">
      {state?.ok && state.code ? (
        <div className="space-y-3 rounded-[var(--radius-md)] border border-primary/30 bg-primary-soft p-4">
          <div className="text-center">
            <p className="text-sm font-semibold text-primary">{state.message}</p>
            <p className="my-2 select-all font-mono text-3xl font-bold tracking-[0.15em]">{state.code}</p>
            <p className="text-sm text-muted-foreground">Нэг удаа, 72 цагийн дотор хүчинтэй. Энэ код дахин харагдахгүй.</p>
          </div>
          <div className="rounded-[var(--radius-md)] bg-white p-3">
            <p className="mb-1.5 text-sm font-semibold">Ажилтанд өгөх заавар</p>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {list.map((s) => <li key={s}>{s}</li>)}
            </ol>
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(message);
                setCopied(true);
                setTimeout(() => setCopied(false), 2500);
              } catch { /* clipboard blocked: the text above can be selected manually */ }
            }}
          >
            {copied ? "Хуулсан ✓" : "Зааврыг хуулах (мессежээр илгээх)"}
          </Button>
          <p className="text-xs text-muted-foreground">Кодыг биечлэн эсвэл найдвартай сувгаар (ажилтны өөрийн утас) өгнө. Админ ажилтны нууц үгийг хэзээ ч мэдэхгүй — ажилтан өөрөө сонгоно.</p>
        </div>
      ) : null}
      {state && !state.ok && <Alert variant="error">{state.message}</Alert>}
      <SubmitButton variant={state?.ok ? "outline" : "default"} className="w-full" pendingText="Үүсгэж байна…">
        {state?.ok ? "Шинэ код үүсгэх" : label}
      </SubmitButton>
    </form>
  );
}
