"use client";
import { useActionState, useMemo, useRef, useState } from "react";
import { EmployeePicker, type PickPerson } from "@/components/employee-picker";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { WEEKDAY_LABELS, WEEKDAY_ORDER } from "@/lib/employee-status";
import type { ActionState } from "@/lib/action-state";
import { CATEGORIES, CHANNEL_LABELS, CHANNELS, DESTINATIONS, type Channel } from "@/lib/notify-links";
import { previewOccurrences } from "@/lib/schedule-time";
import { formatDateTime } from "@/lib/format";

// Documented Timely limits (POST /notifications): title ≤ 255, body ≤ 2000,
// a push notification shows about the first 500 characters of the body.
const TITLE_LIMIT = 255;
const BODY_LIMIT = 2000;
const PUSH_VISIBLE = 500;
const WEBPUSH_VISIBLE = 160; // our push payload keeps the first 160 characters

export type Repeat = "ONCE" | "DAILY" | "WORKDAYS" | "WEEKLY" | "MONTHLY" | "INTERVAL";
export type NotificationDefaults = {
  title: string;
  body: string;
  recipients: string[];
  scheduled: boolean;
  repeat: Repeat;
  date: string;
  time: string;
  weekdays: number[];
  channel?: Channel;
  link?: string;
  category?: string;
  extraTimes?: string;
  monthDays?: string;
  intervalMinutes?: string;
  endDate?: string;
};

export type Audience = {
  /** Eligible for Timely (linked). Others can only get Web Push. */
  timelyIds: string[];
  /** Have at least one active Web Push device. */
  pushIds: string[];
  /** role code -> member ids (within the eligible list) */
  roleMembers: Record<string, string[]>;
  pushEnabled: boolean;
};

const ROLE_NAMES: Record<string, string> = { SYSTEM_ADMIN: "Админ", MANAGER: "Менежер", EMPLOYEE: "Ажилтан" };

const check = "h-5 w-5 accent-[#772C7C]";

function PhonePreview({ title, body, time, channel = "TIMELY" }: { title: string; body: string; time: string; channel?: Channel }) {
  const apps = channel === "BOTH" ? (["TIMELY", "WEB_PUSH"] as const) : ([channel] as const);
  return (
    <figure aria-label="Утсан дээрх урьдчилсан харагдац" className="mx-auto w-full max-w-[300px]">
      <div className="rounded-[36px] border-[10px] border-[#242022] bg-[#F5F5F5] px-3 pb-10 pt-3 shadow-sm">
        <div className="mx-auto mb-6 h-5 w-24 rounded-full bg-[#242022]" aria-hidden />
        <p className="text-center text-4xl font-light text-[#242022]" aria-hidden>
          {time || "09:00"}
        </p>
        {apps.map((app) => {
          const limit = app === "WEB_PUSH" ? WEBPUSH_VISIBLE : PUSH_VISIBLE;
          const shown = body.length > limit ? `${body.slice(0, limit)}…` : body;
          return (
            <div key={app} className="mt-6 rounded-2xl bg-white/95 p-3 shadow-sm first:mt-6 [&+&]:mt-2">
              <div className="flex items-center gap-2 text-xs text-[#666666]">
                <span className={cn("grid h-5 w-5 place-items-center rounded-md text-[10px] font-bold text-white", app === "WEB_PUSH" ? "bg-[#772C7C]" : "bg-[#242022]")} aria-hidden>
                  {app === "WEB_PUSH" ? "M" : "T"}
                </span>
                <span className="font-semibold uppercase tracking-wide">{app === "WEB_PUSH" ? "Mixel" : "Timely"}</span>
                <span className="ml-auto">одоо</span>
              </div>
              <p className="mt-1.5 break-words text-[15px] font-semibold text-[#242022]">{title || "Гарчиг"}</p>
              <p className="mt-0.5 line-clamp-4 whitespace-pre-line break-words text-sm text-[#242022]">{shown || "Мэдэгдлийн текст энд харагдана."}</p>
            </div>
          );
        })}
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
  audience,
  testAction,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  people: PickPerson[];
  audience: Audience;
  testAction?: (s: ActionState, fd: FormData) => Promise<ActionState>;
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
  const [channel, setChannel] = useState<Channel>(defaults.channel ?? "TIMELY");
  const [link, setLink] = useState(defaults.link ?? "");
  const [allEmployees, setAllEmployees] = useState(false);
  const [depts, setDepts] = useState<string[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [date, setDate] = useState(defaults.date);
  const [weekdays, setWeekdays] = useState<number[]>(defaults.weekdays);
  const [extraTimes, setExtraTimes] = useState(defaults.extraTimes ?? "");
  const [monthDays, setMonthDays] = useState(defaults.monthDays ?? "1");
  const [intervalMinutes, setIntervalMinutes] = useState(defaults.intervalMinutes ?? "120");
  const [endDate, setEndDate] = useState(defaults.endDate ?? "");
  const [testState, testFormAction, testPending] = useActionState(testAction ?? (async () => null), null);
  const confirmRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Timely can only reach linked people; Web Push / both reach everyone eligible.
  const timelySet = useMemo(() => new Set(audience.timelyIds), [audience.timelyIds]);
  const pushSet = useMemo(() => new Set(audience.pushIds), [audience.pushIds]);
  const pool = useMemo(() => (channel === "TIMELY" ? people.filter((p) => timelySet.has(p.id)) : people), [channel, people, timelySet]);
  const departments = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of pool) if (p.departmentId && p.department) m.set(p.departmentId, p.department);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [pool]);
  const resolved = useMemo(() => {
    const poolIds = new Set(pool.map((p) => p.id));
    const ids = new Set(recipients.filter((id) => poolIds.has(id)));
    if (allEmployees) pool.forEach((p) => ids.add(p.id));
    if (depts.length) pool.forEach((p) => p.departmentId && depts.includes(p.departmentId) && ids.add(p.id));
    for (const r of roles) for (const id of audience.roleMembers[r] ?? []) if (poolIds.has(id)) ids.add(id);
    return [...ids];
  }, [pool, recipients, allEmployees, depts, roles, audience.roleMembers]);
  const outside = recipients.filter((id) => !pool.some((p) => p.id === id)).length;
  const withPush = resolved.filter((id) => pushSet.has(id)).length;
  const withTimely = resolved.filter((id) => timelySet.has(id)).length;
  const runs = useMemo(() => {
    if (!scheduled) return [];
    try {
      return previewOccurrences({ repeat, timeOfDay: time, startDate: date, weekdays: repeat === "WEEKLY" ? weekdays.join(",") : repeat === "WORKDAYS" ? "1,2,3,4,5" : repeat === "DAILY" ? "0,1,2,3,4,5,6" : null, extraTimes, monthDays, intervalMinutes: parseInt(intervalMinutes, 10) || 0, endDate: endDate || null }, new Date(), 5);
    } catch {
      return [];
    }
  }, [scheduled, repeat, time, date, weekdays, extraTimes, monthDays, intervalMinutes, endDate]);

  const count = resolved.length;
  const needsTyped = count > confirmAbove;
  const tooLong = title.length > TITLE_LIMIT || body.length > BODY_LIMIT;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form ref={formRef} action={formAction} className="space-y-5" noValidate>
        <Card className="space-y-4 p-4">
          <Field label="Суваг" htmlFor="n-channel">
            <Select id="n-channel" name="channel" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
              {CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
            </Select>
          </Field>
          {channel !== "TIMELY" && !audience.pushEnabled && (
            <p className="rounded-[var(--radius-md)] bg-warning-soft px-3 py-2 text-sm text-warning">Web Push сервер дээр идэвхгүй байна. Мэдэгдэл апп доторх «Мэдэгдэл» хэсэгт хадгалагдана, утсанд очихгүй.</p>
          )}
          <EmployeePicker key={channel === "TIMELY" ? "t" : "p"} name="recipients" label="Хүлээн авагч" placeholder="Утасны дугаар эсвэл нэрээр хайх" people={pool} defaultSelected={recipients.filter((id) => pool.some((p) => p.id === id))} onChange={setRecipients} hint={channel === "TIMELY" ? "Timely-тэй холбогдсон ажилтнууд. Мэдэгдэл Timely аппад очно." : "Web Push: ажилтан утсан дээрээ мэдэгдэл идэвхжүүлсэн байх шаардлагатай."} />
          {outside > 0 && <p className="text-sm text-warning">{outside} сонгосон хүн Timely-тэй холбогдоогүй тул энэ сувгаар хасагдана.</p>}
          <details className="rounded-[var(--radius-md)] border border-border px-3 py-2">
            <summary className="cursor-pointer text-[15px] font-semibold">Бүлгээр сонгох (хэлтэс, үүрэг, бүх ажилтан)</summary>
            <div className="mt-3 space-y-3">
              <label className="flex min-h-11 items-center gap-2 text-[15px]">
                <input type="checkbox" name="allEmployees" checked={allEmployees} onChange={(e) => setAllEmployees(e.target.checked)} className={check} /> Бүх идэвхтэй ажилтан ({pool.length})
              </label>
              {departments.length > 0 && (
                <fieldset>
                  <legend className="mb-1 text-sm font-semibold text-muted-foreground">Хэлтэс</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {departments.map(([id, name]) => (
                      <label key={id} className="flex min-h-11 items-center gap-2 text-[15px]">
                        <input type="checkbox" name="departments" value={id} checked={depts.includes(id)} onChange={(e) => setDepts((d) => (e.target.checked ? [...d, id] : d.filter((x) => x !== id)))} className={check} /> {name}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <fieldset>
                <legend className="mb-1 text-sm font-semibold text-muted-foreground">Үүрэг</legend>
                <div className="flex flex-wrap gap-x-4">
                  {Object.keys(ROLE_NAMES).map((r) => (
                    <label key={r} className="flex min-h-11 items-center gap-2 text-[15px]">
                      <input type="checkbox" name="roles" value={r} checked={roles.includes(r)} onChange={(e) => setRoles((x) => (e.target.checked ? [...x, r] : x.filter((y) => y !== r)))} className={check} /> {ROLE_NAMES[r]}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </details>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            Нийт <strong className="text-foreground">{count}</strong> хүлээн авагч
            {channel !== "WEB_PUSH" && ` · Timely: ${withTimely}`}
            {channel !== "TIMELY" && ` · Web Push төхөөрөмжтэй: ${withPush}`}
            {channel !== "TIMELY" && count > withPush && ` (${count - withPush} хүн зөвхөн апп дотроос харна)`}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Дарахад нээгдэх хуудас" htmlFor="n-link" hint={channel === "TIMELY" ? "Timely нь холбоос нээдэггүй; апп доторх мэдэгдэлд хэрэглэнэ." : undefined}>
              <Select id="n-link" name="link" value={link} onChange={(e) => setLink(e.target.value)}>
                {DESTINATIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              </Select>
            </Field>
            <Field label="Ангилал" htmlFor="n-category">
              <Select id="n-category" name="category" defaultValue={defaults.category ?? "GENERAL_ANNOUNCEMENT"}>
                {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
            </Field>
          </div>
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
                  <option value="DAILY">Өдөр бүр</option>
                  <option value="WORKDAYS">Ажлын өдөр бүр (Даваа–Баасан)</option>
                  <option value="WEEKLY">Долоо хоногийн сонгосон өдрүүдэд</option>
                  <option value="MONTHLY">Сарын сонгосон өдрүүдэд</option>
                  <option value="INTERVAL">Тодорхой минут тутам</option>
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={repeat === "ONCE" ? "Огноо" : "Эхлэх огноо"} htmlFor="n-date">
                  <Input id="n-date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
                </Field>
                <Field label={repeat === "INTERVAL" ? "Эхлэх цаг (Улаанбаатар)" : "Цаг (Улаанбаатар)"} htmlFor="n-time">
                  <Input id="n-time" name="time" type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
                </Field>
              </div>
              {repeat === "WEEKLY" && (
                <fieldset>
                  <legend className="mb-1 text-[15px] font-semibold">Гарагууд</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {WEEKDAY_ORDER.map((d) => (
                      <label key={d} className="flex min-h-11 items-center gap-2 text-[15px]">
                        <input type="checkbox" name="weekdays" value={d} checked={weekdays.includes(d)} onChange={(e) => setWeekdays((w) => (e.target.checked ? [...w, d] : w.filter((x) => x !== d)))} className={check} /> {WEEKDAY_LABELS[d]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {repeat === "MONTHLY" && (
                <Field label="Сарын өдрүүд" htmlFor="n-monthdays" hint="Таслалаар: 1, 15, L (L = сарын сүүлийн өдөр). Тухайн сард байхгүй өдөр (жишээ нь 31) тэр сард алгасагдана.">
                  <Input id="n-monthdays" name="monthDays" value={monthDays} onChange={(e) => setMonthDays(e.target.value)} placeholder="1, 15, L" />
                </Field>
              )}
              {repeat === "INTERVAL" && (
                <Field label="Завсар (минут)" htmlFor="n-interval" hint="Хамгийн багадаа 60 минут.">
                  <Input id="n-interval" name="intervalMinutes" type="number" min={60} step={15} value={intervalMinutes} onChange={(e) => setIntervalMinutes(e.target.value)} />
                </Field>
              )}
              {["DAILY", "WORKDAYS", "WEEKLY", "MONTHLY"].includes(repeat) && (
                <Field label="Нэмэлт цагууд (заавал биш)" htmlFor="n-extra" hint="Нэг өдөрт хэд хэдэн удаа: 13:00, 17:30">
                  <Input id="n-extra" name="extraTimes" value={extraTimes} onChange={(e) => setExtraTimes(e.target.value)} placeholder="13:00, 17:30" />
                </Field>
              )}
              {repeat !== "ONCE" && (
                <Field label="Дуусах огноо (заавал биш)" htmlFor="n-end">
                  <Input id="n-end" name="endDate" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} min={date} />
                </Field>
              )}
              <div className="rounded-[var(--radius-md)] bg-muted px-3 py-2 text-sm">
                <p className="font-semibold">Дараагийн илгээлтүүд</p>
                {runs.length ? (
                  <ul className="mt-1 space-y-0.5 tabular-nums">{runs.map((r) => <li key={r.toISOString()}>{formatDateTime(r)}</li>)}</ul>
                ) : (
                  <p className="text-muted-foreground">Тохиргоогоор илгээлт гарахгүй байна. Огноо, цагаа шалгана уу.</p>
                )}
              </div>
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
              <PhonePreview title={title} body={body} time={scheduled ? time : ""} channel={channel} />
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
          {testAction && channel !== "TIMELY" && (
            <Button
              variant="outline"
              className="mt-2 w-full lg:ml-2 lg:mt-0 lg:w-auto"
              disabled={testPending || !title.trim()}
              onClick={() => {
                const fd = new FormData();
                fd.set("title", title);
                fd.set("body", body);
                fd.set("link", link);
                testFormAction(fd);
              }}
            >
              {testPending ? "Илгээж байна…" : "Өөрийн төхөөрөмж рүү турших"}
            </Button>
          )}
          {testState && <p role="status" className={cn("mt-2 text-sm", testState.ok ? "text-success" : "text-destructive")}>{testState.message}</p>}
        </div>

        <dialog ref={confirmRef} className="sheet" aria-labelledby="n-confirm-title" onClick={(e) => e.target === confirmRef.current && confirmRef.current?.close()}>
          <div className="pb-safe px-5 pb-5 pt-3">
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-border sm:hidden" aria-hidden />
            <h2 id="n-confirm-title" className="text-lg font-bold">
              {scheduled ? "Мэдэгдэл товлох уу?" : "Мэдэгдэл илгээх үү?"}
            </h2>
            <p className="mt-2 text-[15px]">
              <strong>{count}</strong> ажилтанд «{title.trim()}» гарчигтай мэдэгдэл ({CHANNEL_LABELS[channel]}) {scheduled ? "товлогдоно." : channel === "WEB_PUSH" ? `илгээгдэнэ. ${withPush} хүн төхөөрөмж дээрээ хүлээн авах боломжтой.` : !live ? "Timely-д туршилтаар бүртгэгдэнэ. Утсанд очихгүй." : testMode ? "Timely-ээр зөвхөн туршилтын жагсаалтад байгаа хүмүүст очно." : "илгээгдэнэ."}
            </p>
            <ul className="mt-2 max-h-40 overflow-y-auto text-sm">
              {pool.filter((p) => resolved.includes(p.id)).slice(0, 200).map((p) => (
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
          <PhonePreview title={title} body={body} time={scheduled ? time : ""} channel={channel} />
        </div>
      </aside>
    </div>
  );
}
