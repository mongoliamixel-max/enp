// BTGT feasibility study (PoC): shared types, Mongolian labels and the
// Markdown export. Pure — used by the server (report) and the browser (export).
// Contains only SANITIZED technical metadata: path templates ({id}, {date}),
// field NAMES (never values), table headers and counts — never business rows,
// cookies, credentials or hidden-field values.

/** How sure we are about a behaviour. */
export type Evidence = "observed" | "verified-read" | "inferred" | "unknown" | "potential-write";

export const EVIDENCE_LABELS: Record<Evidence, string> = {
  observed: "Ажиглагдсан",
  "verified-read": "Зөвхөн унших нь баталгаажсан",
  inferred: "Таамаглал (нэр/бүтцээс)",
  unknown: "Тодорхойгүй",
  "potential-write": "Өөрчлөлт хийж болзошгүй",
};

export type LinkKind = "approved-read" | "explorer-approved" | "unverified" | "potential-write" | "javascript" | "external" | "anchor";

export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  "approved-read": "Баталгаажсан унших хуудас",
  "explorer-approved": "Админ баталгаажуулсан судлах хуудас",
  unverified: "Нээгээгүй (гараар хянах)",
  "potential-write": "Өөрчлөлт хийж болзошгүй — хориглосон",
  javascript: "JavaScript үйлдэл",
  external: "Гадны хост",
  anchor: "Хуудас доторх холбоос",
};

export type Feasibility = "feasible" | "potential" | "vendor" | "test-env" | "unsupported" | "insufficient";

export const FEASIBILITY_LABELS: Record<Feasibility, string> = {
  feasible: "Ажиглалтаар техникийн боломжтой",
  potential: "Боломжтой байж магадгүй, баталгаажаагүй",
  vendor: "Албан ёсны API / нийлүүлэгчийн туслалцаа шаардлагатай",
  "test-env": "Тусдаа тест орчин шаардлагатай",
  unsupported: "Одоогоор дэмжихгүй",
  insufficient: "Мэдээлэл хангалтгүй",
};

export type Risk = "low" | "medium" | "high";
export const RISK_LABELS: Record<Risk, string> = { low: "Бага", medium: "Дунд", high: "Өндөр" };

export type LinkInfo = { template: string; text: string; kind: LinkKind; pages: string[] };
export type MenuItem = { text: string; template: string | null; kind: LinkKind | null };
export type MenuInfo = { label: string; items: MenuItem[]; page: string };
export type TableInfo = { selector: string; headers: string[]; rowCount: number };
export type FieldInfo = {
  name: string;
  tag: "input" | "select" | "textarea";
  type: string;
  required: boolean;
  hidden: boolean;
  multiple?: boolean;
  optionCount?: number;
};

export type FormPurpose = "search" | "login" | "data-entry" | "unknown";
export const PURPOSE_LABELS: Record<FormPurpose, string> = {
  search: "Хайлт / шүүлтүүр",
  login: "Нэвтрэлт",
  "data-entry": "Мэдээлэл оруулах / өөрчлөх",
  unknown: "Тодорхойгүй",
};

export type FormInfo = {
  id: string;
  page: string;
  module: string;
  /** Path template of the target, or null when the request is built by JavaScript. */
  action: string | null;
  actionKind: LinkKind | null;
  method: "GET" | "POST";
  enctype: string | null;
  fields: FieldInfo[];
  requiredFields: string[];
  optionalFields: string[];
  hiddenFields: string[];
  csrfFields: string[];
  submitLabels: string[];
  jsHandlers: string[];
  hasFileUpload: boolean;
  purpose: FormPurpose;
  evidence: Evidence;
  feasibility: Feasibility;
  risk: Risk;
  notes: string[];
  missing: string[];
  /** Pseudo-form: named inputs outside any <form> (sent by JavaScript). */
  orphan: boolean;
};

export type ScriptRef = {
  kind: "ajax" | "fetch" | "xhr" | "location" | "endpoint-ref" | "script-src";
  method: string | null;
  template: string;
  evidence: Evidence;
  page: string;
};

export type PageReport = {
  key: string;
  label: string;
  path: string;
  status: "ok" | "failed" | "skipped";
  httpStatus: number | null;
  durationMs: number;
  error: string | null;
  title: string | null;
  menus: MenuInfo[];
  links: LinkInfo[];
  tables: TableInfo[];
  forms: FormInfo[];
  scriptRefs: ScriptRef[];
  handlers: { event: string; count: number }[];
  handlerFunctions: string[];
  pagination: string[];
  /** Records the existing parser read from this page (shown, never stored). */
  parsed: { parser: string; records: number; ok: boolean; message: string | null } | null;
};

export type EndpointInfo = { template: string; methods: string[]; evidence: Evidence; sources: string[] };

export type Discovery = {
  startedAt: string;
  finishedAt: string;
  baseUrl: string;
  requests: number;
  writeEnabled: false;
  writeRequested: boolean;
  explorerPagesConfigured: number;
  pages: PageReport[];
  modules: string[];
  menus: MenuInfo[];
  links: LinkInfo[];
  forms: FormInfo[];
  endpoints: EndpointInfo[];
};

export type Answer = "yes" | "partial" | "no" | "unknown";
export const ANSWER_LABELS: Record<Answer, string> = {
  yes: "Тийм (баталгаажсан)",
  partial: "Хэсэгчлэн",
  no: "Үгүй / одоогоор боломжгүй",
  unknown: "Тодорхойгүй",
};

export type FeasibilityReport = {
  generatedAt: string;
  questions: { n: number; question: string; answer: Answer; text: string }[];
  confirmed: string[];
  potential: string[];
  unverified: string[];
  vendor: string[];
  testEnv: string[];
  limitations: string[];
  hosting: string[];
  recommendation: string;
};

export type StudyResult = { discovery: Discovery; report: FeasibilityReport };

const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Sanitized Markdown export of a study (Mongolian). */
export function studyMarkdown({ discovery: d, report: r }: StudyResult): string {
  const out: string[] = [];
  out.push(`# BTGT интеграцийн боломжийн судалгаа (PoC)`, "");
  out.push(`- Үүсгэсэн: ${r.generatedAt}`, `- BTGT: ${d.baseUrl}`, `- BTGT руу илгээсэн хүсэлт: ${d.requests}`, `- Бичих үйлдэл: УНТРААЛТТАЙ (BTGT_WRITE_ENABLED=false, кодонд хатуу)`, "");
  out.push(`## Асуултын хариулт`, "");
  for (const q of r.questions) out.push(`### ${q.n}. ${q.question}`, "", `**${ANSWER_LABELS[q.answer]}.** ${q.text}`, "");
  const list = (title: string, items: string[]) => {
    out.push(`## ${title}`, "");
    out.push(...(items.length ? items.map((i) => `- ${i}`) : ["- —"]), "");
  };
  list("Баталгаажсан", r.confirmed);
  list("Боломжтой байж магадгүй", r.potential);
  list("Баталгаажуулж чадаагүй", r.unverified);
  list("Нийлүүлэгчийн туслалцаа шаардлагатай", r.vendor);
  list("Тест орчин шаардлагатай", r.testEnv);
  list("Техникийн хязгаарлалт", r.limitations);
  list("Хостинг дээрх ажиллагаа", r.hosting);
  out.push(`## Зөвлөмж`, "", r.recommendation, "");
  out.push(`## Шинжилсэн хуудсууд`, "", `| Хуудас | Зам | Төлөв | HTTP | Хугацаа | Задлалт |`, `|---|---|---|---|---|---|`);
  for (const p of d.pages) {
    const parsed = p.parsed ? `${p.parsed.parser}: ${p.parsed.ok ? `${p.parsed.records} бичлэг` : esc(p.parsed.message ?? "алдаа")}` : "—";
    out.push(`| ${esc(p.label)} | \`${esc(p.path)}\` | ${p.status === "ok" ? "Амжилттай" : p.status === "failed" ? `Алдаа: ${esc(p.error ?? "")}` : "Алгассан"} | ${p.httpStatus ?? "—"} | ${p.durationMs} мс | ${parsed} |`);
  }
  out.push("", `## Цэс ба модулиуд`, "");
  for (const m of d.menus) out.push(`- **${esc(m.label)}**: ${m.items.map((i) => esc(i.text)).join(", ") || "—"}`);
  if (!d.menus.length) out.push("- Цэс илэрсэнгүй");
  out.push("", `## Мэдээлэл оруулах / форм`, "", `| Модуль | Зорилго | Action | Method | Заавал талбар | Hidden | CSRF | Нотолгоо | Боломж | Эрсдэл |`, `|---|---|---|---|---|---|---|---|---|---|`);
  for (const f of d.forms) {
    out.push(`| ${esc(f.module)} | ${PURPOSE_LABELS[f.purpose]} | \`${esc(f.action ?? "JavaScript")}\` | ${f.method} | ${esc(f.requiredFields.join(", ") || "—")} | ${esc(f.hiddenFields.join(", ") || "—")} | ${f.csrfFields.length ? "Тийм" : "Илрээгүй"} | ${EVIDENCE_LABELS[f.evidence]} | ${FEASIBILITY_LABELS[f.feasibility]} | ${RISK_LABELS[f.risk]} |`);
  }
  if (!d.forms.length) out.push("| — | | | | | | | | | |");
  out.push("", `## Илэрсэн endpoint-ууд`, "", `| Загвар | Method | Нотолгоо | Эх сурвалж |`, `|---|---|---|---|`);
  for (const e of d.endpoints) out.push(`| \`${esc(e.template)}\` | ${e.methods.join(", ") || "—"} | ${EVIDENCE_LABELS[e.evidence]} | ${esc(e.sources.join(", "))} |`);
  out.push("", "_Зөвхөн техникийн, цэвэрлэсэн мэдээлэл. Бизнесийн бичлэг, cookie, нууц үг, hidden талбарын утга агуулаагүй._", "");
  return out.join("\n");
}
