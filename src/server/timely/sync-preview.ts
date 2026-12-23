// "Timely-тэй тулгаж шалгах": a READ-ONLY comparison of the Timely employee
// list with the local employees table. It shows, before anything is changed,
//   * whether the Timely response matches the documented EmployeeListItem
//     (invalid items, malformed fields, undocumented fields — names only);
//   * what a sync would do: create, link (by phone), update (which fields),
//     count as missing;
//   * which local records are not Timely employees (test/mock or manual
//     accounts) and therefore stay out of the pickers while
//     "employees.requireTimely" is on.
// Nothing is written. No worker IDs or phone numbers are returned.
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { isMock, timelyEmployees } from "@/server/timely/service";
import { TimelyError, type TimelyWorker } from "@/server/timely/client";
import { linkCandidateWhere, syncAllowed } from "@/server/timely/sync";
import { normalizePhone } from "@/lib/format";

const LIST_LIMIT = 25;

export type NamedRow = { name: string; department: string | null; position: string | null };

export type SyncPreview = {
  ok: boolean;
  message: string;
  source: "TIMELY" | "MOCK";
  /** Response vs the documented schema */
  fetched: number;
  invalid: number;
  duplicates: number;
  fieldIssues: { field: string; count: number }[];
  unknownFields: string[];
  matchesDocs: boolean;
  /** What a sync would do */
  create: { count: number; rows: NamedRow[] };
  link: { count: number; rows: { local: string; timely: string }[] };
  update: { count: number; fields: { name: number; position: number; department: number; phone: number; status: number } };
  unchanged: number;
  missing: { count: number; rows: NamedRow[] };
  newDepartments: string[];
  /** Local records that are not Timely employees */
  localOnly: { count: number; test: number; manual: number; rows: (NamedRow & { kind: "TEST" | "MANUAL"; admin: boolean })[] };
  requireTimely: boolean;
};

const fullNameOf = (w: TimelyWorker) => [w.lastName, w.firstName].filter(Boolean).join(" ").trim() || "Нэргүй ажилтан";

function empty(source: "TIMELY" | "MOCK", message: string): SyncPreview {
  return {
    ok: false,
    message,
    source,
    fetched: 0,
    invalid: 0,
    duplicates: 0,
    fieldIssues: [],
    unknownFields: [],
    matchesDocs: false,
    create: { count: 0, rows: [] },
    link: { count: 0, rows: [] },
    update: { count: 0, fields: { name: 0, position: 0, department: 0, phone: 0, status: 0 } },
    unchanged: 0,
    missing: { count: 0, rows: [] },
    newDepartments: [],
    localOnly: { count: 0, test: 0, manual: 0, rows: [] },
    requireTimely: true,
  };
}

export async function previewEmployeeSync(): Promise<SyncPreview> {
  const source = isMock() ? "MOCK" : "TIMELY";
  const allowed = syncAllowed();
  if (!allowed.ok) return empty(source, allowed.message);

  let res: Awaited<ReturnType<typeof timelyEmployees>>;
  try {
    res = await timelyEmployees();
  } catch (e) {
    return empty(source, e instanceof TimelyError ? e.message : "Timely-с ажилтны жагсаалт авч чадсангүй.");
  }

  const unique = new Map<number, TimelyWorker>();
  for (const w of res.workers) unique.set(w.workerId, w);
  const fieldIssues = Object.entries(res.fieldIssues ?? {})
    .map(([field, count]) => ({ field, count }))
    .sort((a, b) => b.count - a.count);
  const unknownFields = res.unknownFields ?? [];

  const [locals, departments, settings] = await Promise.all([
    prisma.employee.findMany({
      select: {
        id: true,
        fullName: true,
        firstName: true,
        lastName: true,
        position: true,
        phone: true,
        timelyEmployeeId: true,
        timelyStatusLabel: true,
        isActive: true,
        isTestParticipant: true,
        dataSource: true,
        department: { select: { name: true, timelyDivisionId: true } },
        roles: { select: { role: { select: { code: true } } } },
      },
    }),
    prisma.department.findMany({ select: { name: true, timelyDivisionId: true } }),
    getSettings(),
  ]);
  const byWorker = new Map(locals.filter((l) => l.timelyEmployeeId).map((l) => [Number(l.timelyEmployeeId), l]));
  const divisionIds = new Set(departments.map((d) => d.timelyDivisionId).filter((x): x is number => x !== null));
  const deptNames = new Set(departments.map((d) => d.name));

  const out = empty(source, "");
  out.ok = true;
  out.fetched = unique.size;
  out.invalid = res.invalid;
  out.duplicates = res.workers.length - unique.size;
  out.fieldIssues = fieldIssues;
  out.unknownFields = unknownFields;
  out.matchesDocs = res.invalid === 0 && fieldIssues.length === 0;
  out.requireTimely = settings["employees.requireTimely"] !== "false";

  const newDepts = new Set<string>();
  for (const w of unique.values()) {
    if (w.division && !divisionIds.has(w.division.id)) {
      const name = w.division.name || `Хэлтэс ${w.division.id}`;
      if (!deptNames.has(name)) newDepts.add(name);
    }
    const name = fullNameOf(w);
    const local = byWorker.get(w.workerId);
    if (local) {
      const f = out.update.fields;
      const diff = {
        name: local.fullName !== name.slice(0, 120),
        position: (local.position ?? null) !== (w.position?.slice(0, 120) ?? null),
        department: (local.department?.timelyDivisionId ?? null) !== (w.division?.id ?? null),
        phone: (local.phone ?? null) !== normalizePhone(w.phone),
        status: (local.timelyStatusLabel ?? null) !== (w.employmentStatus?.slice(0, 60) ?? null),
      };
      for (const k of Object.keys(diff) as (keyof typeof diff)[]) if (diff[k]) f[k]++;
      const changed = Object.values(diff).some(Boolean);
      if (changed) out.update.count++;
      else out.unchanged++;
      continue;
    }
    // Same rule as the sync (linkCandidateWhere), applied to the rows already loaded.
    const phone = normalizePhone(w.phone);
    const rule = phone ? linkCandidateWhere(phone) : null;
    const candidates = rule
      ? locals.filter((l) => l.phone === rule.phone && l.timelyEmployeeId === rule.timelyEmployeeId && l.isTestParticipant === rule.isTestParticipant && !rule.dataSource.notIn.includes(l.dataSource))
      : [];
    if (candidates.length === 1) {
      out.link.count++;
      if (out.link.rows.length < LIST_LIMIT) out.link.rows.push({ local: candidates[0].fullName, timely: name });
    } else {
      out.create.count++;
      if (out.create.rows.length < LIST_LIMIT) out.create.rows.push({ name, department: w.division?.name ?? null, position: w.position });
    }
  }
  out.newDepartments = [...newDepts].sort((a, b) => a.localeCompare(b, "mn")).slice(0, LIST_LIMIT);

  // Linked locally (this source) but absent from the list -> would be counted as missing.
  for (const l of locals) {
    if (!l.timelyEmployeeId || !l.isActive || unique.has(Number(l.timelyEmployeeId))) continue;
    if (source === "TIMELY" && l.dataSource === "MOCK") continue;
    out.missing.count++;
    if (out.missing.rows.length < LIST_LIMIT) out.missing.rows.push({ name: l.fullName, department: l.department?.name ?? null, position: l.position });
  }

  // Active local records with no Timely link that the sync will not link.
  const linkedLocalNames = new Set(out.link.rows.map((r) => r.local));
  for (const l of locals) {
    if (l.timelyEmployeeId || !l.isActive || linkedLocalNames.has(l.fullName)) continue;
    const kind = l.isTestParticipant || l.dataSource === "MOCK" || l.dataSource === "TEST" ? "TEST" : "MANUAL";
    out.localOnly.count++;
    if (kind === "TEST") out.localOnly.test++;
    else out.localOnly.manual++;
    if (out.localOnly.rows.length < LIST_LIMIT)
      out.localOnly.rows.push({ name: l.fullName, department: l.department?.name ?? null, position: l.position, kind, admin: l.roles.some((r) => r.role.code === "SYSTEM_ADMIN") });
  }

  const docs = out.matchesDocs ? "Хариу баримт бичигтэй таарч байна." : `Хариуны ${out.invalid} бичлэг баримт бичигтэй таарахгүй байна.`;
  out.message = `${docs} Timely-д ${out.fetched} ажилтан: ${out.create.count} шинээр нэмэгдэнэ, ${out.link.count} одоо байгаа бүртгэлтэй холбогдоно, ${out.update.count} шинэчлэгдэнэ.`;
  return out;
}
