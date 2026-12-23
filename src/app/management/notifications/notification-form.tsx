"use client";
import { useActionState, useRef, useState } from "react";
import { EmployeePicker, type PickPerson } from "@/components/employee-picker";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { WEEKDAY_LABELS, WEEKDAY_ORDER } from "@/lib/employee-status";
import type { ActionState } from "@/lib/action-state";

// Documented Timely limits (POST /notifications): title ≤ 255, body ≤ 2000,
// a push notification shows about the first 500 characters of the body.
const TITLE_LIMIT = 255;
const BODY_LIMIT = 2000;
const PUSH_VISIBLE = 500;

export type NotificationDefaults = {
  title: string;
  body: string;
  recipients: string[];
  scheduled: boolean;
  repeat: "ONCE" | "WORKDAYS" | "WEEKLY";
  date: string;
  time: string;
  weekdays: number[];
};

const check = "h-5 w-5 accent-[#772C7C]";

function PhonePreview({ title, body, time }: { title: string; body: string; time: string }) {
  const shown = body.length > PUSH_VISIBLE ? `${body.slice(0, PUSH_VISIBLE)}…` : body;
  return (
    <figure aria-label="Утсан дээрх урьдчилсан харагдац" className="mx-auto w-full max-w-[300px]">
      <div className="rounded-[36px] border-[10px] border-[#242022] bg-[#F5F5F5] px-3 pb-10 pt-3 shadow-sm">
        <div className="mx-auto mb-6 h-5 w-24 rounded-full bg-[#242022]" aria-hidden />
        <p className="text-center text-4xl font-light text-[#242022]" aria-hidden>
          {time || "09:00"}
        </p>
        <div className="mt-6 rounded-2xl bg-white/95 p-3 shadow-sm">
          <div className="flex items-center gap-2 text-xs text-[#666666]">
            <span className="grid h-5 w-5 place-items-center rounded-md bg-[#242022] text-[10px] font-bold text-white" aria-hidden>
              T
            </span>
            <span className="font-semibold uppercase tracking-wide">Timely</span>
            <span className="ml-auto">одоо</span>
          </div>
          <p className="mt-1.5 break-words text-[15px] font-semibold text-[#242022]">{title || "Гарчиг"}</p>
          <p className="mt-0.5 line-clamp-4 whitespace-pre-line break-words text-sm text-[#242022]">{shown || "Мэдэгдлийн текст энд харагдана."}</p>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-sm text-muted-foreground">
        Урьдчилсан харагдац. Бодит харагдах байдал утасны загвар, тохиргооноос хамаарч өөр байж болно.
      </figcaption>
    </figure>
  );
}

function Counter({ n, max, warnAt }: { n: number; max: number; warnAt?: number }) {
  return (
    <span className={cn("text-sm tabular-nums", n > max ? "text-destructive" : warnAt && n > warnAt ? "text-warning" : "text-muted-foreground")} aria-live="polite">
      {n}/{max}
    </span>
  );
}

export function NotificationForm({
  action,
  people,
  defaults,
  confirmAbove,
  submitLabel,
  allowSendNow = true,
  live,
  testMode,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  people: PickPerson[];
  defaults: NotificationDefaults;
  confirmAbove: number;
  submitLabel?: string;
  allowSendNow?: boolean;
  live: boolean;
  testMode: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [title, setTitle] = useState(defaults.title);
  const [body, setBody] = useState(defaults.body);
  const [recipients, setRecipients] = useState<string[]>(defaults.recipients);
  const [scheduled, setScheduled] = useState(defaults.scheduled || !allowSendNow);
  const [repeat, setRepeat] = useState(defaults.repeat);
  const [time, setTime] = useState(defaults.time);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const confirmRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const count = recipients.length;
  const needsTyped = count > confirmAbove;
  const tooLong = title.length > TITLE_LIMIT || body.length > BODY_LIMIT;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form ref={formRef} action={formAction} className="space-y-5" noValidate>
        <Card className="space-y-4 p-4">
          <EmployeePicker name="recipients" label="Хүлээн авагч" placeholder="Утасны дугаар эсвэл нэрээр хайх" people={people} defaultSelected={defaults.recipients} onChange={setRecipients} required hint="Дугаарыг 8 орноор эсвэл +976 угтвартай оруулж ажилтнаа сонгоно. Мэдэгдэл Timely аппад очно." />
          <Field label="Гарчиг" htmlFor="n-title">
            <Input id="n-title" name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={TITLE_LIMIT} required />
            <span className="mt-1 flex justify-end">
              <Counter n={title.length} max={TITLE_LIMIT} />
            </span>
          </Field>
          <Field label="Мэдэгдлийн текст" htmlFor="n-body">
            <Textarea id="n-body" name="body" rows={5} value={body} onChange={(e) => setBody(e.target.value)} maxLength={BODY_LIMIT} required />
            <span className="mt-1 flex items-center justify-between gap-3">
              <span className="text-sm text-muted-foreground">{body.length > PUSH_VISIBLE ? `Утасны мэдэгдэлд эхний ${PUSH_VISIBLE} тэмдэгт харагдана.` : ""}</span>
              <Counter n={body.length} max={BODY_LIMIT} warnAt={PUSH_VISIBLE} />
            </span>
          </Field>
        </Card>

        <Card className="space-y-4 p-4">
          {allowSendNow ? (
            <Switch label="Товлож илгээх" description="Унтраасан үед даруй илгээнэ." checked={scheduled} onCheckedChange={setScheduled} />
          ) : null}
          {scheduled && <input type="hidden" name="scheduled" value="on" />}
          {scheduled && (
            <div className="space-y-4">
              <Field label="Давтамж" htmlFor="n-repeat">
                <Select id="n-repeat" name="repeat" value={repeat} onChange={(e) => setRepeat(e.target.value as NotificationDefaults["repeat"])}>
                  <option value="ONCE">Нэг удаа</option>
                  <option value="WORKDAYS">Ажлын өдөр бүр (Даваа–Баасан)</option>
                  <option value="WEEKLY">Долоо хоногийн сонгосон өдрүүдэд</option>
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={repeat === "ONCE" ? "Огноо" : "Эхлэх огноо"} htmlFor="n-date">
                  <Input id="n-date" name="date" type="date" defaultValue={defaults.date} required />
                </Field>
                <Field label="Цаг (Улаанбаатар)" htmlFor="n-time">
                  <Input id="n-time" name="time" type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
                </Field>
              </div>
              {repeat === "WEEKLY" && (
                <fieldset>
                  <legend className="mb-1 text-[15px] font-semibold">Гарагууд</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {WEEKDAY_ORDER.map((d) => (
                      <label key={d} className="flex min-h-11 items-center gap-2 text-[15px]">
                        <input type="checkbox" name="weekdays" value={d} defaultChecked={defaults.weekdays.includes(d)} className={check} /> {WEEKDAY_LABELS[d]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          )}
        </Card>

        {/* Live preview on phones: collapsible, directly under the form. */}
        <div className="lg:hidden">
          <Button variant="outline" className="w-full" aria-expanded={previewOpen} onClick={() => setPreviewOpen((v) => !v)}>
            {previewOpen ? "Урьдчилсан харагдацыг хаах" : "Урьдчилсан харагдац үзэх"}
          </Button>
          {previewOpen && (
            <div className="mt-4">
              <PhonePreview title={title} body={body} time={scheduled ? time : ""} />
            </div>
          )}
        </div>

        {!live && <p className="rounded-[var(--radius-md)] bg-warning-soft px-3 py-2 text-sm text-warning">
          Бодит илгээлт унтраалттай. Одоо илгээвэл зөвхөн түүхэнд бүртгэгдэнэ. <a className="font-semibold underline" href="/management/timely#delivery">Илгээлтийн тохиргоо</a>
        </p>}
        {testMode && <p className="rounded-[var(--radius-md)] bg-warning-soft px-4 py-3 text-[15px] text-warning">Туршилтын горим идэвхтэй: зөвхөн туршилтын жагсаалтад байгаа ажилтнуудад бодитоор илгээнэ, бусад нь «Алгассан» гэж бүртгэгдэнэ.</p>}
        {state && !state.ok && (
          <p role="alert" className="rounded-[var(--radius-md)] bg-destructive-soft px-4 py-3 text-[15px] text-destructive">
            {state.message}
          </p>
        )}
        <input type="hidden" name="confirmCount" value={needsTyped ? confirm : ""} />
        <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-10 lg:static">
          <Button className="w-full shadow-sm lg:w-auto" disabled={pending || !count || !title.trim() || !body.trim() || tooLong} onClick={() => confirmRef.current?.showModal()}>
            {submitLabel ?? (scheduled ? "Товлох" : "Илгээх")}
            {count ? ` (${count})` : ""}
          </Button>
        </div>

        <dialog ref={confirmRef} className="sheet" aria-labelledby="n-confirm-title" onClick={(e) => e.target === confirmRef.current && confirmRef.current?.close()}>
          <div className="pb-safe px-5 pb-5 pt-3">
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-border sm:hidden" aria-hidden />
            <h2 id="n-confirm-title" className="text-lg font-bold">
              {scheduled ? "Мэдэгдэл товлох уу?" : "Мэдэгдэл илгээх үү?"}
            </h2>
            <p className="mt-2 text-[15px]">
              <strong>{count}</strong> ажилтанд «{title.trim()}» гарчигтай мэдэгдэл {scheduled ? "товлогдоно." : !live ? "туршилтаар бүртгэгдэнэ. Утсанд очихгүй." : testMode ? "зөвхөн туршилтын жагсаалтад байгаа хүмүүст очно." : "Timely апп руу илгээгдэнэ."}
            </p>
            <ul className="mt-2 max-h-40 overflow-y-auto text-sm">
              {people.filter(p => recipients.includes(p.id)).map(p => (
                <li key={p.id} className="py-1 tabular-nums">{[p.name, p.phone, p.department].filter(Boolean).join(" · ")}</li>
              ))}
            </ul>
            {needsTyped && (
              <Field label={`Баталгаажуулахын тулд хүлээн авагчийн тоог (${count}) бичнэ үү`} htmlFor="n-confirm">
                <Input id="n-confirm" inputMode="numeric" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
              </Field>
            )}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
              <Button
                disabled={pending || (needsTyped && confirm !== String(count))}
                onClick={() => {
                  confirmRef.current?.close();
                  formRef.current?.requestSubmit();
                }}
              >
                {pending ? "Түр хүлээнэ үү…" : "Тийм, баталгаажуулах"}
              </Button>
              <Button variant="ghost" onClick={() => confirmRef.current?.close()}>
                Буцах
              </Button>
            </div>
          </div>
        </dialog>
      </form>

      <aside className="hidden lg:block" aria-label="Урьдчилсан харагдац">
        <div className="sticky top-8">
          <p className="mb-3 text-sm font-semibold text-muted-foreground">Урьдчилсан харагдац</p>
          <PhonePreview title={title} body={body} time={scheduled ? time : ""} />
        </div>
      </aside>
    </div>
  );
}
