// Response shape of POST /api/management/timely/sync-preview (was SyncPreview in src/server/timely/sync-preview.ts).
export type NamedRow = { name: string; department: string | null; position: string | null };

export type SyncPreview = {
  ok: boolean;
  message: string;
  source: "TIMELY" | "MOCK";
  fetched: number;
  invalid: number;
  duplicates: number;
  fieldIssues: { field: string; count: number }[];
  unknownFields: string[];
  matchesDocs: boolean;
  create: { count: number; rows: NamedRow[] };
  link: { count: number; rows: { local: string; timely: string }[] };
  update: { count: number; fields: { name: number; position: number; department: number; phone: number; status: number } };
  unchanged: number;
  missing: { count: number; rows: NamedRow[] };
  newDepartments: string[];
  localOnly: { count: number; test: number; manual: number; rows: (NamedRow & { kind: "TEST" | "MANUAL"; admin: boolean })[] };
  requireTimely: boolean;
};
