"use client";
// Admin → Тохиргоо → BTGT интеграц → Системийн боломж судлах (feasibility PoC).
// Read-only by design: there is NO save/submit control for BTGT data here.
// Everything is fetched on a manual click and kept only in browser memory.
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { btgtPreviewAction, btgtStudyAction, type PreviewModule, type PreviewResult } from "@/app/actions/btgt-explorer";
import {
  ANSWER_LABELS, EVIDENCE_LABELS, FEASIBILITY_LABELS, LINK_KIND_LABELS, PURPOSE_LABELS, RISK_LABELS,
  studyMarkdown, type Answer, type Evidence, type Feasibility, type LinkKind, type StudyResult,
} from "@/lib/btgt-feasibility";
import { Card, SectionTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";

export type ConnectionInfo = {
  baseUrl: string;
  maskedUser: string;
  missing: string[];
  status: string;
  lastLoginAt: string | null;
  explorerPages: number;
  writeRequested: boolean;
  today: string;
};

const MODULES: { key: PreviewModule; label: string; dated: boolean }[] = [
  { key: "shipments", label: "Хаагдсан ачилт (ClosedOrderList) — ≤7 хоног", dated: true },
  { key: "customer-orders", label: "Харилцагчийн захиалга (OrderListShop2) — ≤3 хоног", dated: true },
];

const KIND_VARIANT: Record<LinkKind, BadgeVariant> = {
  "approved-read": "success", "explorer-approved": "primary", unverified: "outline", "potential-write": "destructive", javascript: "warning", external: "outline", anchor: "outline",
};
const EVIDENCE_VARIANT: Record<Evidence, BadgeVariant> = { observed: "default", "verified-read": "success", inferred: "warning", unknown: "outline", "potential-write": "destructive" };
const FEAS_VARIANT: Record<Feasibility, BadgeVariant> = { feasible: "success", potential: "warning", vendor: "primary", "test-env": "primary", unsupported: "destructive", insufficient: "outline" };
const ANSWER_VARIANT: Record<Answer, BadgeVariant> = { yes: "success", partial: "warning", no: "destructive", unknown: "outline" };

function download(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <span className="text-[15px] text-muted-foreground">{label}</span>
      <span className="text-[15px] font-medium sm:text-right">{children}</span>
    </div>
  );
}

function Fold({ title, count, children, open = false }: { title: string; count?: number; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="rounded-[var(--radius-md)] border border-border bg-white" open={open}>
      <summary className="cursor-pointer select-none px-4 py-3 text-[15px] font-semibold">
        {title}
        {count !== undefined && <span className="ml-2 text-sm font-normal text-muted-foreground">({count})</span>}
      </summary>
      <div className="border-t border-border p-3">{children}</div>
    </details>
  );
}

const Code = ({ children }: { children: React.ReactNode }) => <code className="break-all rounded bg-muted px-1.5 py-0.5 text-[13px]">{children}</code>;

export function BtgtFeasibilityPanel({ info }: { info: ConnectionInfo }) {
  const [study, setStudy] = useState<StudyResult>();
  const [studyError, setStudyError] = useState("");
  const [studying, startStudy] = useTransition();

  const ready = !info.missing.length && info.status === "CONNECTED";

  return (
    <div className="space-y-6">
      {/* A ---------------------------------------------------------------- */}
      <div>
        <SectionTitle>А. Холболтын мэдээлэл</SectionTitle>
        <Card className="px-4">
          <div className="divide-y divide-border">
            <Row label="BTGT хаяг">{info.baseUrl}</Row>
            <Row label="Нэвтрэх нэр">{info.maskedUser || <span className="text-destructive">Тохируулаагүй</span>}</Row>
            <Row label="Одоо байгаа нэвтрэлт">
              <Badge variant={ready ? "success" : "outline"}>{info.missing.length ? `Дутуу: ${info.missing.join(", ")}` : info.status === "CONNECTED" ? "Холбогдсон (шифрлэгдсэн сесс)" : "Холбогдоогүй"}</Badge>
            </Row>
            <Row label="Сүүлд нэвтэрсэн">{info.lastLoginAt ?? "—"}</Row>
            <Row label="Админ баталгаажуулсан судлах хуудас (BTGT_EXPLORER_PAGES)">{info.explorerPages}</Row>
            <Row label="BTGT руу бичих">
              <Badge variant="success">Унтраалттай (кодонд хатуу)</Badge>
            </Row>
          </div>
        </Card>
        {info.writeRequested && <Alert variant="warning" className="mt-3">BTGT_WRITE_ENABLED=true гэж тохируулсан байна. Энэ PoC уг утгыг үл тоомсорлож, бичих үйлдлийг үргэлж хориглоно.</Alert>}
        {!ready && (
          <Alert variant="warning" className="mt-3">
            Судалгаа одоо байгаа BTGT холболтыг ашиглана. <Link className="font-semibold underline" href="/management/sales-analytics?tab=settings">Борлуулалтын шинжилгээ → Тохиргоо</Link> хэсгээс холбогдоно уу.
          </Alert>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            disabled={!ready || studying}
            onClick={() =>
              startStudy(async () => {
                setStudyError("");
                const r = await btgtStudyAction();
                if (r.ok) setStudy(r.result);
                else setStudyError(r.message);
              })
            }
          >
            {studying ? "Судалж байна… (≈10–30 сек)" : "Системийн бүтцийг судлах"}
          </Button>
          <span className="text-sm text-muted-foreground">Зөвхөн баталгаажсан унших хуудсуудыг GET-ээр нээнэ. Илэрсэн холбоос, формыг нээхгүй, илгээхгүй.</span>
        </div>
        {studyError && <Alert variant="error" className="mt-3">{studyError}</Alert>}
      </div>

      {/* B ---------------------------------------------------------------- */}
      <StructureSection study={study} />

      {/* C ---------------------------------------------------------------- */}
      <LivePreview ready={ready} today={info.today} />

      {/* D ---------------------------------------------------------------- */}
      <EntrySection study={study} />

      {/* E ---------------------------------------------------------------- */}
      <ReportSection study={study} />
    </div>
  );
}

function StructureSection({ study }: { study?: StudyResult }) {
  const [kind, setKind] = useState<LinkKind | "">("");
  if (!study) {
    return (
      <div>
        <SectionTitle>Б. Системийн бүтэц</SectionTitle>
        <Card className="p-4 text-[15px] text-muted-foreground">“Системийн бүтцийг судлах” товчийг дарна уу.</Card>
      </div>
    );
  }
  const d = study.discovery;
  const links = kind ? d.links.filter((l) => l.kind === kind) : d.links;
  return (
    <div className="space-y-2">
      <SectionTitle>Б. Системийн бүтэц</SectionTitle>
      <p className="text-sm text-muted-foreground">
        {d.pages.filter((p) => p.status === "ok").length}/{d.pages.length} хуудас · {d.requests} хүсэлт · {d.modules.length} модуль · {d.menus.length} цэс · {d.links.length} холбоос · {d.forms.length} форм · {d.endpoints.length} endpoint
      </p>
      <Fold title="Шинжилсэн хуудсууд" count={d.pages.length} open>
        <Table>
          <THead><TR><TH>Хуудас</TH><TH>Зам</TH><TH>Төлөв</TH><TH>HTTP</TH><TH>Хугацаа</TH><TH>Хүснэгт</TH><TH>Задлалт</TH></TR></THead>
          <TBody>
            {d.pages.map((p) => (
              <TR key={p.key}>
                <TD>{p.label}{p.title && <div className="text-xs text-muted-foreground">{p.title}</div>}</TD>
                <TD><Code>{p.path}</Code></TD>
                <TD><Badge variant={p.status === "ok" ? "success" : p.status === "failed" ? "destructive" : "outline"}>{p.status === "ok" ? "Амжилттай" : p.status === "failed" ? "Алдаа" : "Алгассан"}</Badge>{p.error && <div className="text-xs text-muted-foreground">{p.error}</div>}</TD>
                <TD>{p.httpStatus ?? "—"}</TD>
                <TD className="whitespace-nowrap">{p.durationMs} мс</TD>
                <TD className="text-xs">{p.tables.map((t) => `${t.selector} (${t.headers.length} багана, ${t.rowCount} мөр)`).join("; ") || "—"}{p.pagination.length > 0 && <div className="text-muted-foreground">{p.pagination.join("; ")}</div>}</TD>
                <TD className="text-xs">{p.parsed ? (p.parsed.ok ? `${p.parsed.parser}: ${p.parsed.records} бичлэг` : `Алдаа: ${p.parsed.message}`) : "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Fold>
      <Fold title="Модуль ба цэс" count={d.menus.length}>
        {d.menus.length ? (
          <ul className="space-y-2 text-[15px]">
            {d.menus.map((m) => (
              <li key={m.label}>
                <b>{m.label}</b>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {m.items.map((i, n) => (
                    <span key={n} title={i.template ?? ""} className="rounded border border-border px-2 py-0.5 text-sm">
                      {i.text}{i.kind && <span className="ml-1 text-xs text-muted-foreground">· {LINK_KIND_LABELS[i.kind]}</span>}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Цэс илэрсэнгүй. Цэс JavaScript-ээр үүсдэг байж магадгүй (орон нутагт хөтчөөр шалгах).</p>}
      </Fold>
      <Fold title="Илэрсэн хуудас / холбоос (нээгээгүй)" count={d.links.length}>
        <div className="mb-2 flex items-center gap-2">
          <Select aria-label="Төрлөөр шүүх" value={kind} onChange={(e) => setKind(e.target.value as LinkKind | "")} className="max-w-xs">
            <option value="">Бүх төрөл</option>
            {(Object.keys(LINK_KIND_LABELS) as LinkKind[]).map((k) => <option key={k} value={k}>{LINK_KIND_LABELS[k]} ({d.links.filter((l) => l.kind === k).length})</option>)}
          </Select>
        </div>
        <Table>
          <THead><TR><TH>Текст</TH><TH>Загвар</TH><TH>Ангилал</TH><TH>Хаана</TH></TR></THead>
          <TBody>
            {links.slice(0, 300).map((l) => (
              <TR key={l.template}><TD>{l.text}</TD><TD><Code>{l.template}</Code></TD><TD><Badge variant={KIND_VARIANT[l.kind]}>{LINK_KIND_LABELS[l.kind]}</Badge></TD><TD className="text-xs">{l.pages.join(", ")}</TD></TR>
            ))}
          </TBody>
        </Table>
      </Fold>
      <Fold title="Endpoint-ууд (холбоос, форм, JavaScript)" count={d.endpoints.length}>
        <Table>
          <THead><TR><TH>Загвар</TH><TH>Method</TH><TH>Нотолгоо</TH><TH>Эх сурвалж</TH></TR></THead>
          <TBody>
            {d.endpoints.slice(0, 300).map((e) => (
              <TR key={e.template}><TD><Code>{e.template}</Code></TD><TD>{e.methods.join(", ") || "—"}</TD><TD><Badge variant={EVIDENCE_VARIANT[e.evidence]}>{EVIDENCE_LABELS[e.evidence]}</Badge></TD><TD className="text-xs">{e.sources.join(", ")}</TD></TR>
            ))}
          </TBody>
        </Table>
        {d.pages.some((p) => p.handlerFunctions.length) && (
          <p className="mt-3 text-sm"><b>JavaScript үйлдлийн нэрс (onclick г.м.):</b> {[...new Set(d.pages.flatMap((p) => p.handlerFunctions))].join(", ")}</p>
        )}
      </Fold>
    </div>
  );
}

const PAGE = 20;

function LivePreview({ ready, today }: { ready: boolean; today: string }) {
  const [module, setModule] = useState<PreviewModule>("shipments");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [stack, setStack] = useState<{ label: string; result: Extract<PreviewResult, { ok: true }> }[]>([]);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [pending, start] = useTransition();
  const current = stack.at(-1);

  const filtered = useMemo(() => {
    if (!current) return [];
    const needle = q.trim().toLowerCase();
    return current.result.rows.map((r, i) => ({ r, i })).filter(({ r }) => !needle || r.some((c) => c?.toLowerCase().includes(needle)));
  }, [current, q]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));

  const load = (input: Parameters<typeof btgtPreviewAction>[0], label: string, push: boolean) =>
    start(async () => {
      setError("");
      const r = await btgtPreviewAction(input);
      if (!r.ok) return setError(r.message);
      setStack((s) => [...(push ? s : []), { label, result: r }]);
      setQ("");
      setPage(0);
    });

  return (
    <div>
      <SectionTitle>В. Шууд дата харах (MariaDB-д импортлохгүй)</SectionTitle>
      <Card className="space-y-3 p-4">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            load({ module, from, to }, MODULES.find((m) => m.key === module)!.label, false);
          }}
        >
          <label className="text-xs">Модуль
            <Select value={module} onChange={(e) => setModule(e.target.value as PreviewModule)}>
              {MODULES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </Select>
          </label>
          <label className="text-xs">Эхлэх огноо<Input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} required /></label>
          <label className="text-xs">Дуусах огноо<Input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} required /></label>
          <Button type="submit" disabled={!ready || pending}>{pending ? "Уншиж байна…" : "BTGT-ээс шууд унших"}</Button>
        </form>
        <p className="text-sm text-muted-foreground">Ачилтын мөрөөс “Захиалгууд”, захиалгын мөрөөс “Падаан”-ыг нээж дэлгэрэнгүйг харна (ShopClosedOrderList → ViewOrder). Зөвхөн баталгаажсан хуудсуудын холбоосоор.</p>
        {error && <Alert variant="error">{error}</Alert>}
        {current && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {stack.map((s, i) => (
                <span key={i} className="flex items-center gap-2">
                  {i > 0 && <span className="text-muted-foreground">›</span>}
                  {i < stack.length - 1 ? <button className="text-primary underline" onClick={() => { setStack(stack.slice(0, i + 1)); setPage(0); setQ(""); }}>{s.label}</button> : <b>{s.label}</b>}
                </span>
              ))}
            </div>
            <div className="grid gap-x-6 gap-y-1 rounded-[var(--radius-md)] bg-muted/60 p-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <span>Эх сурвалж: <Code>{current.result.source}</Code></span>
              <span>HTTP төлөв: <b>{current.result.httpStatus ?? "—"}</b></span>
              <span>Хугацаа: <b>{current.result.durationMs} мс</b> · {current.result.requests} хүсэлт</span>
              <span>Нийт мөр: <b>{current.result.total}</b>{current.result.truncated && ` (эхний ${current.result.rows.length}-ийг харуулав)`}</span>
              <span>DB импорт шаардлагатай эсэх: <Badge variant="success">Үгүй — санах ойд л</Badge></span>
              <span>Уншсан: {new Date(current.result.at).toLocaleString("mn-MN")}</span>
            </div>
            {current.result.meta.length > 0 && (
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {current.result.meta.map(([k, v]) => <div key={k}><dt className="inline text-muted-foreground">{k}: </dt><dd className="inline font-medium">{v}</dd></div>)}
              </dl>
            )}
            {current.result.warnings.map((w) => <Alert key={w} variant="warning">{w}</Alert>)}
            <Input placeholder="Хайх (харуулж буй мөрүүд дотроос)" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} className="max-w-sm" aria-label="Хайх" />
            <Table>
              <THead><TR>{current.result.columns.map((c) => <TH key={c}>{c}</TH>)}<TH>Дэлгэрэнгүй</TH></TR></THead>
              <TBody>
                {filtered.slice(page * PAGE, page * PAGE + PAGE).map(({ r, i }) => {
                  const drill = current.result.drill[i];
                  return (
                    <TR key={i}>
                      {r.map((c, j) => <TD key={j} className="whitespace-nowrap text-sm">{c ?? "—"}</TD>)}
                      <TD>
                        {drill ? (
                          <Button size="sm" variant="outline" disabled={pending} onClick={() => load({ module: drill.module, path: drill.path }, `${drill.module === "invoice" ? "Падаан" : "Захиалгууд"} ${r[0] ?? ""}`, true)}>
                            {drill.module === "invoice" ? "Падаан" : "Захиалгууд"}
                          </Button>
                        ) : "—"}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            {!filtered.length && <p className="text-sm text-muted-foreground">Мөр алга.</p>}
            {pages > 1 && (
              <div className="flex items-center gap-2 text-sm">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Өмнөх</Button>
                <span>{page + 1} / {pages}</span>
                <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Дараах</Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

function EntrySection({ study }: { study?: StudyResult }) {
  return (
    <div>
      <SectionTitle>Г. Мэдээлэл оруулах боломж (зөвхөн судалгаа)</SectionTitle>
      <Alert variant="info" className="mb-3">Энэ хэсэгт BTGT руу илгээх, хадгалах товч БАЙХГҮЙ. Формуудыг зөвхөн HTML-ээс ажиглаж ангилсан. Action URL олдсон нь бичих интеграц ажиллана гэсэн нотолгоо биш.</Alert>
      {!study ? (
        <Card className="p-4 text-[15px] text-muted-foreground">Судалгаа ажиллуулсны дараа илэрсэн формууд энд харагдана.</Card>
      ) : !study.discovery.forms.length ? (
        <Card className="p-4 text-[15px] text-muted-foreground">Шинжилсэн хуудсуудад форм илэрсэнгүй. Форм бүхий хуудсыг хөтчөөр шалгаж, зөвхөн харуулдаг бол BTGT_EXPLORER_PAGES-д нэмнэ үү.</Card>
      ) : (
        <div className="space-y-2">
          {study.discovery.forms.map((f) => (
            <Fold key={f.id} title={`${f.module} — ${PURPOSE_LABELS[f.purpose]} · ${f.method} ${f.action ?? "(JavaScript)"}`}>
              <div className="mb-2 flex flex-wrap gap-2">
                <Badge variant={EVIDENCE_VARIANT[f.evidence]}>{EVIDENCE_LABELS[f.evidence]}</Badge>
                <Badge variant={FEAS_VARIANT[f.feasibility]}>{FEASIBILITY_LABELS[f.feasibility]}</Badge>
                <Badge variant={f.risk === "high" ? "destructive" : f.risk === "medium" ? "warning" : "success"}>Эрсдэл: {RISK_LABELS[f.risk]}</Badge>
              </div>
              <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                <div><dt className="text-muted-foreground">Хуудас</dt><dd>{f.page}</dd></div>
                <div><dt className="text-muted-foreground">Action / method</dt><dd><Code>{f.action ?? "JavaScript бүрдүүлдэг"}</Code> {f.method}{f.enctype ? ` · ${f.enctype}` : ""}</dd></div>
                <div><dt className="text-muted-foreground">Заавал талбар (required)</dt><dd>{f.requiredFields.join(", ") || "—"}</dd></div>
                <div><dt className="text-muted-foreground">Бусад талбар</dt><dd className="break-words">{f.optionalFields.join(", ") || "—"}</dd></div>
                <div><dt className="text-muted-foreground">Hidden талбар (нэр л)</dt><dd>{f.hiddenFields.join(", ") || "—"}</dd></div>
                <div><dt className="text-muted-foreground">CSRF</dt><dd>{f.csrfFields.join(", ") || "Илрээгүй"}</dd></div>
                <div><dt className="text-muted-foreground">Товчны нэр</dt><dd>{f.submitLabels.join(", ") || "—"}</dd></div>
                <div><dt className="text-muted-foreground">Сонголтын талбар</dt><dd>{f.fields.filter((x) => x.tag === "select").map((x) => `${x.name} (${x.optionCount ?? 0} сонголт${x.multiple ? ", олон" : ""})`).join(", ") || "—"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-muted-foreground">JavaScript</dt><dd className="break-words">{f.jsHandlers.join(" · ") || "—"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-muted-foreground">Ажиглалт</dt><dd>{f.notes.join(" ")}</dd></div>
                <div className="sm:col-span-2"><dt className="text-muted-foreground">Дутуу мэдээлэл</dt><dd>{f.missing.join("; ") || "—"}</dd></div>
              </dl>
            </Fold>
          ))}
        </div>
      )}
    </div>
  );
}

function ReportSection({ study }: { study?: StudyResult }) {
  if (!study) {
    return (
      <div>
        <SectionTitle>Д. Судалгааны үр дүн</SectionTitle>
        <Card className="p-4 text-[15px] text-muted-foreground">Тайлан судалгааны дараа үүснэ.</Card>
      </div>
    );
  }
  const r = study.report;
  const stamp = r.generatedAt.slice(0, 10);
  const list = (title: string, items: string[]) => (
    <div>
      <h4 className="mb-1 font-semibold">{title}</h4>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">{items.length ? items.map((i, n) => <li key={n}>{i}</li>) : <li>—</li>}</ul>
    </div>
  );
  return (
    <div>
      <SectionTitle
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => download(`btgt-feasibility-${stamp}.json`, JSON.stringify(study, null, 2), "application/json")}>JSON</Button>
            <Button size="sm" variant="outline" onClick={() => download(`btgt-feasibility-${stamp}.md`, studyMarkdown(study), "text/markdown")}>Markdown</Button>
          </div>
        }
      >
        Д. Судалгааны үр дүн
      </SectionTitle>
      <Card className="space-y-4 p-4 text-[15px]">
        <ol className="space-y-3">
          {r.questions.map((q) => (
            <li key={q.n}>
              <div className="font-semibold">{q.n}. {q.question}</div>
              <div className="mt-1"><Badge variant={ANSWER_VARIANT[q.answer]}>{ANSWER_LABELS[q.answer]}</Badge> <span className="text-sm">{q.text}</span></div>
            </li>
          ))}
        </ol>
        <div className="grid gap-4 md:grid-cols-2">
          {list("Баталгаажсан", r.confirmed)}
          {list("Боломжтой байж магадгүй", r.potential)}
          {list("Баталгаажуулж чадаагүй", r.unverified)}
          {list("Нийлүүлэгчийн туслалцаа шаардлагатай", r.vendor)}
          {list("Тест орчин шаардлагатай", r.testEnv)}
          {list("Техникийн хязгаарлалт", r.limitations)}
          {list("Хостинг дээрх ажиллагаа", r.hosting)}
        </div>
        <Alert variant="info"><b>Зөвлөмж:</b> {r.recommendation}</Alert>
      </Card>
    </div>
  );
}
