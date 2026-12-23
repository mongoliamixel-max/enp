"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmployeePicker, type PickPerson } from "@/components/employee-picker";
import { WEEKDAY_LABELS, WEEKDAY_ORDER } from "@/lib/employee-status";
import type { ActionState } from "@/lib/action-state";

export type RuleView = {
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  attendance: boolean;
  supported: boolean;
  blockers: string[];
  firstTime: string;
  secondTime: string;
  weekdays: number[];
  scope: "ALL" | "DEPARTMENTS" | "EMPLOYEES";
  departmentIds: string[];
  employeeIds: string[];
  title1: string;
  body1: string;
  title2: string;
  body2: string;
  lastRun: string | null;
  lastStatus: string | null;
  lastSummary: string | null;
  nextRun: string | null;
};

const check = "h-5 w-5 accent-[#772C7C]";

export function AutomationCard({
  rule,
  save,
  preview,
  departments,
  people,
}: {
  rule: RuleView;
  save: (s: ActionState, fd: FormData) => Promise<ActionState>;
  preview: ((s: ActionState, fd: FormData) => Promise<ActionState>) | null;
  departments: { id: string; name: string }[];
  people: PickPerson[];
}) {
  const [scope, setScope] = useState(rule.scope);
  const statusBadge = !rule.supported ? <Badge variant="outline">Боломжгүй</Badge> : rule.enabled ? <Badge variant="success">Идэвхтэй</Badge> : <Badge>Идэвхгүй</Badge>;

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[17px] font-bold">{rule.name}</h3>
          <p className="text-[15px] text-muted-foreground">{rule.description}</p>
        </div>
        {statusBadge}
      </div>

      {rule.supported && <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[15px]">
        {rule.attendance && (
          <>
            <dt className="text-muted-foreground">Цаг</dt>
            <dd>
              {rule.firstTime}
              {rule.secondTime ? `, давтан ${rule.secondTime}` : ""} · {rule.weekdays.map((d) => WEEKDAY_LABELS[d].slice(0, 2)).join(", ")}
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Сүүлд ажилласан</dt>
        <dd>{rule.lastRun ? `${rule.lastRun} · ${rule.lastStatus === "OK" ? "Амжилттай" : rule.lastStatus === "SKIPPED" ? "Алгассан" : "Алдаатай"}` : "Ажиллаагүй"}</dd>
        <dt className="text-muted-foreground">Дараагийн ажиллах</dt>
        <dd>{rule.nextRun ?? "—"}</dd>
      </dl>}
      {rule.lastSummary && <p className="mt-2 rounded-[var(--radius-md)] bg-muted px-3 py-2 text-sm">{rule.lastSummary}</p>}

      {rule.blockers.length > 0 && (
        <div className="mt-3 rounded-[var(--radius-md)] bg-warning-soft px-4 py-3 text-[15px] text-warning">
          <p className="font-semibold">{rule.supported ? "Ажиллахгүй байгаа шалтгаан:" : "Зөвхөн Timely-д үүссэн хүсэлтийг автоматаар илрүүлэх боломжгүй."}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {rule.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}

      {rule.supported && (
        <details className="group mt-4 rounded-[var(--radius-md)] border border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 font-semibold">
            Засах
            <span className="text-muted-foreground transition-transform group-open:rotate-180" aria-hidden>
              ▾
            </span>
          </summary>
          <ActionForm action={save} className="space-y-4 border-t border-border p-4">
            <Switch name="enabled" defaultChecked={rule.enabled} label="Идэвхжүүлэх" description="Серверийн TIMELY_AUTOMATION_ENABLED болон мэдэгдлийн идэвхжүүлэлт мөн шаардлагатай." />
            {rule.attendance && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Эхний сануулга" htmlFor={`${rule.key}-t1`}>
                    <Input id={`${rule.key}-t1`} name="firstTime" type="time" defaultValue={rule.firstTime} required />
                  </Field>
                  <Field label="Давтан сануулга (заавал биш)" htmlFor={`${rule.key}-t2`}>
                    <Input id={`${rule.key}-t2`} name="secondTime" type="time" defaultValue={rule.secondTime} />
                  </Field>
                </div>
                <fieldset>
                  <legend className="mb-1 text-[15px] font-semibold">Ажлын өдөр</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {WEEKDAY_ORDER.map((d) => (
                      <label key={d} className="flex min-h-11 items-center gap-2 text-[15px]">
                        <input type="checkbox" name="weekdays" value={d} defaultChecked={rule.weekdays.includes(d)} className={check} /> {WEEKDAY_LABELS[d]}
                      </label>
                    ))}
                  </div>
                  <p className="text-sm text-muted-foreground">Баярын өдрүүдийг «Системийн тохиргоо» хэсэгт оруулна.</p>
                </fieldset>
              </>
            )}
            <Field label="Хамрах хүрээ" htmlFor={`${rule.key}-scope`}>
              <Select id={`${rule.key}-scope`} name="scope" value={scope} onChange={(e) => setScope(e.target.value as RuleView["scope"])}>
                <option value="ALL">Мэдэгдэл хүлээн авах бүх ажилтан</option>
                <option value="DEPARTMENTS">Сонгосон хэлтсүүд</option>
                <option value="EMPLOYEES">Сонгосон ажилтнууд</option>
              </Select>
            </Field>
            {scope === "DEPARTMENTS" && (
              <fieldset className="max-h-60 overflow-y-auto">
                <legend className="mb-1 text-[15px] font-semibold">Хэлтэс</legend>
                {departments.map((d) => (
                  <label key={d.id} className="flex min-h-11 items-center gap-3 text-[15px]">
                    <input type="checkbox" name="departments" value={d.id} defaultChecked={rule.departmentIds.includes(d.id)} className={check} /> {d.name}
                  </label>
                ))}
              </fieldset>
            )}
            {scope === "EMPLOYEES" && <EmployeePicker name="employees" label="Ажилтан" people={people} defaultSelected={rule.employeeIds} />}
            <Field label={rule.attendance ? "Эхний сануулгын гарчиг" : "Гарчиг"} htmlFor={`${rule.key}-title1`}>
              <Input id={`${rule.key}-title1`} name="title1" defaultValue={rule.title1} maxLength={255} required />
            </Field>
            <Field label={rule.attendance ? "Эхний сануулгын текст" : "Текст"} htmlFor={`${rule.key}-body1`}>
              <Textarea id={`${rule.key}-body1`} name="body1" defaultValue={rule.body1} maxLength={2000} rows={3} required />
            </Field>
            {rule.attendance && (
              <>
                <Field label="Давтан сануулгын гарчиг" htmlFor={`${rule.key}-title2`} hint="Хоосон бол эхнийхийг ашиглана.">
                  <Input id={`${rule.key}-title2`} name="title2" defaultValue={rule.title2} maxLength={255} />
                </Field>
                <Field label="Давтан сануулгын текст" htmlFor={`${rule.key}-body2`}>
                  <Textarea id={`${rule.key}-body2`} name="body2" defaultValue={rule.body2} maxLength={2000} rows={3} />
                </Field>
              </>
            )}
            <SubmitButton className="w-full">Хадгалах</SubmitButton>
          </ActionForm>
        </details>
      )}

      {preview && (
        <div className="mt-3 rounded-[var(--radius-md)] border border-border p-4">
          <p className="text-[15px] font-semibold">Туршиж үзэх (юу ч илгээхгүй)</p>
          <p className="text-sm text-muted-foreground">Одоогийн Timely ирцээр хэнд сануулга очих байсныг тоолно. Нэр харуулахгүй.</p>
          <ActionForm action={preview} showSuccessInline className="mt-3 flex flex-wrap gap-2">
            <SubmitButton name="stage" value="1" variant="outline" size="sm">
              Эхний сануулга
            </SubmitButton>
            <SubmitButton name="stage" value="2" variant="outline" size="sm">
              Давтан сануулга
            </SubmitButton>
          </ActionForm>
        </div>
      )}
    </Card>
  );
}
