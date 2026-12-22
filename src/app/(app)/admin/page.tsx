import { adminPage, adminTitle } from "@/server/page-guards";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { timelyEnv } from "@/server/env";
import { timelyMode } from "@/server/timely/service";
import { REQUIRED_SCOPES } from "@/server/timely/service";
import { syncAllowed } from "@/server/timely/sync";
import { saveSyncSettingsAction, syncEmployeesAction, testConnectionAction } from "@/app/actions/admin";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";

export const generateMetadata = adminTitle("Timely холболт");

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5 text-[15px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

export default async function AdminTimelyPage() {
  await adminPage();
  const s = await getSettings();
  const mode = timelyMode();
  const env = timelyEnv();
  const lastRun = await prisma.syncRun.findFirst({ orderBy: { startedAt: "desc" } });
  const counts = await prisma.employee.groupBy({ by: ["isActive"], _count: true });
  const pending = await prisma.employee.count({ where: { isActive: true, passwordHash: null } });
  const scopes = s["timely.scopes"] ? s["timely.scopes"].split(",") : [];
  const allowed = syncAllowed();
  const active = counts.find((c) => c.isActive)?._count ?? 0;

  return (
    <>
      <h1 className="mb-3 text-[22px] font-bold">Timely холболт</h1>
      {mode === "mock" ? (
        <Alert variant="warning" className="mb-4">
          <b>Туршилтын (MOCK) горим.</b> Жинхэнэ Timely API түлхүүр тохируулаагүй тул туршилтын өгөгдөл ашиглаж байна. Мэдэгдэл жинхэнээр илгээгдэхгүй.
        </Alert>
      ) : null}

      <Card className="divide-y divide-border px-4">
        <Line label="Горим">{mode === "live" ? <Badge variant="success">Жинхэнэ Timely</Badge> : <Badge variant="warning">Туршилт (MOCK)</Badge>}</Line>
        <Line label="API түлхүүр">{env.apiKey ? "Тохируулсан (серверт хадгалагдсан)" : "Тохируулаагүй"}</Line>
        <Line label="Байгууллага">{s["timely.companyName"] || "—"}</Line>
        <Line label="Сүүлд амжилттай">{s["timely.lastApiSuccessAt"] ? formatDateTime(s["timely.lastApiSuccessAt"]) : "—"}</Line>
        {s["timely.lastApiErrorAt"] && (
          <Line label="Сүүлийн алдаа">
            <span className="block">{formatDateTime(s["timely.lastApiErrorAt"])}</span>
            <span className="block text-sm font-normal text-destructive">{s["timely.lastApiError"]}</span>
          </Line>
        )}
        {mode === "live" && (
          <Line label="Түлхүүрийн эрх">
            <span className="flex flex-wrap justify-end gap-1">
              {REQUIRED_SCOPES.map((sc) => (
                <Badge key={sc} variant={scopes.includes(sc) ? "success" : "destructive"}>
                  {sc}
                </Badge>
              ))}
            </span>
          </Line>
        )}
      </Card>
      <ActionForm action={testConnectionAction} className="mt-3" showSuccessInline>
        <SubmitButton variant="outline" className="w-full" pendingText="Шалгаж байна…">
          Холболт шалгах
        </SubmitButton>
      </ActionForm>

      <SectionTitle>Ажилтны синк</SectionTitle>
      <Card className="divide-y divide-border px-4">
        <Line label="Идэвхтэй ажилтан">{active}</Line>
        <Line label="Идэвхжүүлээгүй бүртгэл">{pending}</Line>
        <Line label="Сүүлийн амжилттай синк">{s["timely.lastSyncAt"] ? formatDateTime(s["timely.lastSyncAt"]) : "—"}</Line>
        {lastRun && (
          <Line label="Сүүлийн оролдлого">
            <span className="block">{formatDateTime(lastRun.startedAt)}</span>
            <span className="block text-sm font-normal text-muted-foreground">{lastRun.message}</span>
          </Line>
        )}
      </Card>
      {!allowed.ok && <Alert variant="warning" className="mt-3">{allowed.message}</Alert>}
      <ActionForm action={syncEmployeesAction} className="mt-3" showSuccessInline>
        <SubmitButton className="w-full" pendingText="Синк хийж байна…">
          Ажилтан синк хийх
        </SubmitButton>
      </ActionForm>
      <p className="mt-2 text-sm text-muted-foreground">
        Зөвхөн нэр, хэлтэс, албан тушаал, утас (нэвтрэх нэрийн санал болгоход) хадгална. Регистр, ТТД, цалин, ээлжийн амралтын мэдээлэл авахгүй.
      </p>

      <SectionTitle>Тохиргоо</SectionTitle>
      <Card className="p-4">
        <ActionForm action={saveSyncSettingsAction} className="space-y-4">
          <label className="flex min-h-11 items-center gap-3 text-[15px]">
            <input type="checkbox" name="autoEnabled" defaultChecked={s["sync.autoEnabled"] === "true"} className="h-5 w-5 accent-[#772C7C]" />
            Автомат синк
          </label>
          <Field label="Автомат синкийн давтамж (цаг)" htmlFor="intervalHours">
            <Input id="intervalHours" name="intervalHours" type="number" min={1} max={168} defaultValue={s["sync.intervalHours"]} />
          </Field>
          <label className="flex min-h-11 items-start gap-3 text-[15px]">
            <input type="checkbox" name="autoDeactivate" defaultChecked={s["sync.autoDeactivate"] === "true"} className="mt-0.5 h-5 w-5 accent-[#772C7C]" />
            <span>Timely-д байхгүй болсон ажилтны хандалтыг автоматаар хаах (зөвхөн бүрэн, амжилттай синкийн дараа)</span>
          </label>
          <Field label="Хэдэн удаагийн бүрэн синкт байхгүй бол хаах" htmlFor="missingThreshold">
            <Input id="missingThreshold" name="missingThreshold" type="number" min={1} max={10} defaultValue={s["sync.missingThreshold"]} />
          </Field>
          <Field label="Хугацаа дуусахаас хэдэн цагийн өмнө сануулах" htmlFor="dueSoonHours">
            <Input id="dueSoonHours" name="dueSoonHours" type="number" min={1} max={168} defaultValue={s["notify.dueSoonHours"]} />
          </Field>
          <SubmitButton variant="outline" className="w-full">
            Хадгалах
          </SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
