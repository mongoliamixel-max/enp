// Read-only Timely connection check. Prints status and COUNTS only — no
// personal data, no secrets. Does not send any notification.
// Usage: npx tsx scripts/timely-check.ts
import "./load-env";

async function main() {
  const { getAccessToken, fetchCompany, fetchEmployees } = await import("../src/server/timely/client");
  const step = async <T>(name: string, fn: () => Promise<T>, show: (r: T) => string) => {
    try {
      const r = await fn();
      console.log(`OK   ${name}: ${show(r)}`);
      return r;
    } catch (e) {
      console.log(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  };
  const tok = await step("POST /auth/token", () => getAccessToken(true), (t) => `эрх: ${t.scopes.join(", ") || "—"}`);
  if (tok) {
    for (const s of ["employee:read", "attendance:read", "notification:send"]) console.log(`     ${tok.scopes.includes(s) ? "✓" : "✗"} ${s}`);
    console.log(`     ${tok.scopes.includes("company:read") ? "✓" : "–"} company:read (заавал биш)`);
  }
  if (tok?.scopes.includes("company:read")) await step("GET /company", () => fetchCompany(), (c) => `байгууллага: ${c.name ?? "?"}`);
  await step("GET /employees", () => fetchEmployees(), (r) => `${r.workers.length} идэвхтэй ажилтан, ${r.invalid} буруу бичлэг`);
}
main().then(() => process.exit(0));
