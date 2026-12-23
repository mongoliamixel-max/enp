"use client";
import { useActionState } from "react";
import type { SyncPreviewState } from "@/app/actions/admin";
import { SubmitButton } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

const FIELD_LABELS: Record<string, string> = {
  workerId: "workerId (ажилтны дугаар)",
  firstname: "firstname (нэр)",
  lastname: "lastname (овог)",
  phone: "phone (утас)",
  position: "position (албан тушаал)",
  employmentStatus: "employmentStatus (ажлын төлөв)",
  division: "division (хэлтэс)",
};

function Section({ title, count, tone = "default", children }: { title: string; count: number; tone?: "default" | "warning" | "success"; children?: React.ReactNode }) {
  return (
    <details className="group border-t border-border py-3" open={count > 0 && count <= 10}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3">
        <span className="font-semibold">{title}</span>
        <Badge variant={count === 0 ? "outline" : tone === "warning" ? "warning" : tone === "success" ? "success" : "primary"}>{count}</Badge>
      </summary>
      {children && count > 0 && <div className="mt-2 text-[15px]">{children}</div>}
    </details>
  );
}

function Names({ rows, more }: { rows: { name: string; department: string | null; position: string | null }[]; more: number }) {
  return (
    <ul className="space-y-1">
      {rows.map((r, i) => (
        <li key={`${r.name}-${i}`}>
          {r.name}
          {(r.department || r.position) && <span className="text-muted-foreground"> — {[r.department, r.position].filter(Boolean).join(", ")}</span>}
        </li>
      ))}
      {more > 0 && <li className="text-muted-foreground">… бас {more}</li>}
    </ul>
  );
}

/** "Timely-тэй тулгаж шалгах": read-only comparison before running a sync. */
export function SyncPreviewPanel({ action }: { action: (s: SyncPreviewState) => Promise<SyncPreviewState> }) {
  const [state, formAction] = useActionState(action, null);
  const p = state?.preview;
  return (
    <Card className="mb-4 p-4">
      <form action={formAction} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="font-semibold">Timely-тэй тулгаж шалгах</p>
          <p className="text-sm text-muted-foreground">Timely-н ажилтны жагсаалтыг энд байгаа бүртгэлтэй харьцуулна. Юу ч өөрчлөхгүй.</p>
        </div>
        <SubmitButton variant="outline" pendingText="Шалгаж байна…" className="shrink-0">
          Шалгах
        </SubmitButton>
      </form>

      {state && !state.ok && (
        <p role="alert" className="mt-3 rounded-[var(--radius-md)] bg-destructive-soft px-4 py-3 text-[15px] text-destructive">
          {state.message}
        </p>
      )}

      {p?.ok && (
        <div className="mt-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            {p.source === "MOCK" && <Badge variant="warning">Туршилтын (MOCK) өгөгдөл</Badge>}
            {p.matchesDocs ? <Badge variant="success">Хариу баримт бичигтэй таарсан</Badge> : <Badge variant="destructive">Хариу баримт бичигтэй таарахгүй</Badge>}
            <span className="text-[15px] text-muted-foreground">Timely-д {p.fetched} ажилтан</span>
          </div>

          {(!p.matchesDocs || p.duplicates > 0 || p.unknownFields.length > 0) && (
            <div className="mt-3 rounded-[var(--radius-md)] bg-warning-soft px-4 py-3 text-[15px] text-warning">
              {p.invalid > 0 && <p>{p.invalid} бичлэг баримт бичигт заасан бүтэцгүй тул алгасагдана (хандалт цуцлахгүй).</p>}
              {p.fieldIssues.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {p.fieldIssues.map((f) => (
                    <li key={f.field}>
                      {FIELD_LABELS[f.field] ?? f.field}: {f.count} бичлэгт байхгүй эсвэл төрөл буруу
                    </li>
                  ))}
                </ul>
              )}
              {p.duplicates > 0 && <p>{p.duplicates} давхардсан ажилтан (нэг л удаа тооцно).</p>}
              {p.unknownFields.length > 0 && <p>Баримтжуулаагүй талбар (ашиглахгүй): {p.unknownFields.join(", ")}</p>}
            </div>
          )}

          <div className="mt-3">
            <Section title="Шинээр нэмэгдэх (идэвхжүүлэх хүлээгдэнэ)" count={p.create.count} tone="success">
              <Names rows={p.create.rows} more={p.create.count - p.create.rows.length} />
            </Section>
            <Section title="Одоо байгаа бүртгэлтэй холбогдох (утсаар таарсан)" count={p.link.count}>
              <ul className="space-y-1">
                {p.link.rows.map((r, i) => (
                  <li key={i}>
                    {r.local} <span className="text-muted-foreground">↔ Timely: {r.timely}</span>
                  </li>
                ))}
              </ul>
            </Section>
            <Section title="Мэдээлэл нь шинэчлэгдэх" count={p.update.count}>
              <p className="text-muted-foreground">
                Нэр {p.update.fields.name} · Албан тушаал {p.update.fields.position} · Хэлтэс {p.update.fields.department} · Утас {p.update.fields.phone} · Төлөв {p.update.fields.status}
              </p>
            </Section>
            <Section title="Өөрчлөлтгүй" count={p.unchanged} />
            <Section title="Шинэ хэлтэс" count={p.newDepartments.length}>
              <p>{p.newDepartments.join(", ")}</p>
            </Section>
            <Section title="Timely-д байхгүй болсон (дараалсан синкийн дараа хаагдана)" count={p.missing.count} tone="warning">
              <Names rows={p.missing.rows} more={p.missing.count - p.missing.rows.length} />
            </Section>
            <Section title="Timely-д холбогдохгүй дотоод бүртгэл" count={p.localOnly.count} tone="warning">
              <p className="mb-2 text-muted-foreground">
                Туршилтын {p.localOnly.test}, гараар нэмсэн {p.localOnly.manual}.
                {p.requireTimely ? " Эдгээр нь ажил оноох, мэдэгдэл илгээх жагсаалтад харагдахгүй." : ""} Синк тэднийг өөрчлөхгүй; туршилтын бүртгэлийг «npm run cleanup:test-users»-ээр цэвэрлэнэ.
              </p>
              <ul className="space-y-1">
                {p.localOnly.rows.map((r, i) => (
                  <li key={i}>
                    {r.name} <span className="text-muted-foreground">— {r.kind === "TEST" ? "туршилтын" : "гараар нэмсэн"}{r.admin ? ", админ" : ""}</span>
                  </li>
                ))}
                {p.localOnly.count > p.localOnly.rows.length && <li className="text-muted-foreground">… бас {p.localOnly.count - p.localOnly.rows.length}</li>}
              </ul>
            </Section>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Тохирвол дээрх «Ажилтны мэдээлэл шинэчлэх» товчоор синк хийнэ.</p>
        </div>
      )}
    </Card>
  );
}
