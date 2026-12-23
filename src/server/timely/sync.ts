// Employee synchronisation: Timely is the source of truth for active staff.
//
// Safety rules:
//   * a failed or incomplete fetch changes nothing about access;
//   * a worker is treated as "no longer employed" only after being absent from
//     N consecutive COMPLETE, successful syncs (GET /employees lists active
//     employees only);
//   * if one sync would revoke more than max(3, 10%) accounts at once, all
//     revocations are held back and administrators are alerted;
//   * manually created employees are never touched by reconciliation.
// Only allowlisted fields are stored (see parseEmployeeList).
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { logIntegration } from "@/server/integration-log";
import { getSettings, intSetting, setSetting } from "@/server/settings";
import { timelyEnv } from "@/server/env";
import { isMock, timelyEmployees } from "@/server/timely/service";
import { TimelyError, type TimelyWorker } from "@/server/timely/client";
import { deactivateEmployee } from "@/server/employees";
import { normalizePhone } from "@/lib/format";
import { acquireLock, releaseLock } from "@/server/locks";

export type SyncReport = {
  ok: boolean;
  source: "TIMELY" | "MOCK";
  complete: boolean;
  fetched: number;
  created: number;
  updated: number;
  missing: number;
  deactivated: number;
  held: number;
  invalid: number;
  message: string;
};

/**
 * Existing local records a Timely worker may be linked to by phone: not yet
 * linked and NOT a test/mock account (test data must never take over a real
 * employee's Timely identity).
 */
export function linkCandidateWhere(phone: string) {
  return { phone, timelyEmployeeId: null, isTestParticipant: false, dataSource: { notIn: ["MOCK", "TEST"] } };
}

export function syncAllowed(): { ok: boolean; message: string } {
  if (isMock()) return { ok: true, message: "" };
  if (!timelyEnv().employeeSyncEnabled) return { ok: false, message: "Ажилтны синк идэвхгүй байна (.env: TIMELY_EMPLOYEE_SYNC_ENABLED=true болгоно)." };
  return { ok: true, message: "" };
}

export async function syncEmployees(actorId: string | null, now = new Date()): Promise<SyncReport> {
  const source = isMock() ? "MOCK" : "TIMELY";
  const base: SyncReport = { ok: false, source, complete: false, fetched: 0, created: 0, updated: 0, missing: 0, deactivated: 0, held: 0, invalid: 0, message: "" };
  const allowed = syncAllowed();
  if (!allowed.ok) return { ...base, message: allowed.message };
  // Database lock: one sync at a time across the web process and cron.
  const lock = await acquireLock("employee-sync", 10 * 60_000, now);
  if (!lock) return { ...base, message: "Синк аль хэдийн явагдаж байна." };
  const run = await prisma.syncRun.create({ data: { source, triggeredById: actorId } });
  try {
    let workers: TimelyWorker[];
    let invalid = 0;
    try {
      const res = await timelyEmployees();
      workers = res.workers;
      invalid = res.invalid;
    } catch (e) {
      const message = e instanceof TimelyError ? e.message : "Timely-с ажилтны жагсаалт авч чадсангүй.";
      await prisma.syncRun.update({ where: { id: run.id }, data: { status: "FAILED", message, finishedAt: new Date() } });
      await setSetting("timely.lastApiErrorAt", now.toISOString());
      await setSetting("timely.lastApiError", message.slice(0, 300));
      await logIntegration({ integration: "TIMELY", operation: "employee-sync", level: "ERROR", message: `Синк амжилтгүй, хандалтад өөрчлөлт ороогүй: ${message}` });
      return { ...base, message: `${message} Хандалтад ямар ч өөрчлөлт ороогүй.` };
    }
    const unique = new Map<number, TimelyWorker>();
    for (const w of workers) unique.set(w.workerId, w);
    const complete = invalid === 0 && unique.size > 0 && unique.size === workers.length;
    const report: SyncReport = { ...base, ok: true, complete, fetched: unique.size, invalid };

    // Departments from divisions (link an existing manual department with the same name).
    const deptByDivision = new Map<number, string>();
    for (const w of unique.values()) {
      if (!w.division || deptByDivision.has(w.division.id)) continue;
      const name = (w.division.name || `Хэлтэс ${w.division.id}`).slice(0, 120);
      let dept = await prisma.department.findUnique({ where: { timelyDivisionId: w.division.id } });
      if (!dept) {
        const sameName = await prisma.department.findUnique({ where: { name } });
        dept = sameName && sameName.timelyDivisionId === null
          ? await prisma.department.update({ where: { id: sameName.id }, data: { timelyDivisionId: w.division.id } })
          : await prisma.department.create({ data: { name: sameName ? `${name} (${w.division.id})` : name, code: `${source === "MOCK" ? "MOCK" : "TL"}-DIV-${w.division.id}`, timelyDivisionId: w.division.id } });
      } else if (dept.name !== name) {
        const clash = await prisma.department.findUnique({ where: { name } });
        if (!clash) dept = await prisma.department.update({ where: { id: dept.id }, data: { name } });
      }
      deptByDivision.set(w.division.id, dept.id);
    }

    const employeeRole = await prisma.role.findUnique({ where: { code: "EMPLOYEE" } });
    for (const w of unique.values()) {
      const workerKey = String(w.workerId);
      const fullName = [w.lastName, w.firstName].filter(Boolean).join(" ").trim() || `Ажилтан ${w.workerId}`;
      const phone = normalizePhone(w.phone);
      const data = {
        firstName: w.firstName,
        lastName: w.lastName,
        fullName: fullName.slice(0, 120),
        position: w.position?.slice(0, 120) ?? null,
        departmentId: w.division ? deptByDivision.get(w.division.id) ?? null : null,
        phone,
        timelyStatusLabel: w.employmentStatus?.slice(0, 60) ?? null,
        timelyLastSeenAt: now,
        timelyMissingCount: 0,
        timelySyncedAt: now,
      };
      let emp = await prisma.employee.findUnique({ where: { timelyEmployeeId: workerKey } });
      if (!emp && phone) {
        // Link an existing manual record only when exactly one real (non-test) record has this phone.
        const matches = await prisma.employee.findMany({ where: linkCandidateWhere(phone) });
        if (matches.length === 1) emp = matches[0];
      }
      if (emp) {
        await prisma.employee.update({ where: { id: emp.id }, data: { ...data, timelyEmployeeId: workerKey, dataSource: emp.dataSource === "MANUAL" ? "TIMELY" : emp.dataSource } });
        report.updated++;
      } else {
        const created = await prisma.employee.create({
          data: { ...data, timelyEmployeeId: workerKey, employeeCode: `${source === "MOCK" ? "MOCK" : "TL"}-${w.workerId}`, dataSource: source, isTestParticipant: source === "MOCK" },
        });
        if (employeeRole) await prisma.employeeRole.create({ data: { employeeId: created.id, roleId: employeeRole.id } });
        report.created++; // pending activation: no password until an admin issues a code
      }
    }

    // Reconciliation — only on a complete, successful list.
    if (complete) {
      const settings = await getSettings();
      const threshold = intSetting(settings["sync.missingThreshold"], 2, 1, 10);
      const linked = await prisma.employee.findMany({ where: { dataSource: source, isActive: true, timelyEmployeeId: { not: null } } });
      const missing = linked.filter((e) => !unique.has(Number(e.timelyEmployeeId)));
      report.missing = missing.length;
      for (const e of missing) await prisma.employee.update({ where: { id: e.id }, data: { timelyMissingCount: { increment: 1 } } });
      const due = missing.filter((e) => e.timelyMissingCount + 1 >= threshold);
      const guard = Math.max(3, Math.ceil(linked.length * 0.1));
      if (due.length && settings["sync.autoDeactivate"] === "true") {
        if (due.length > guard) {
          report.held = due.length;
          await logIntegration({
            integration: "TIMELY",
            operation: "employee-sync",
            level: "WARN",
            message: `${due.length} ажилтан Timely-д байхгүй болсон боловч нэг дор олон тул хандалтыг автоматаар хаасангүй. Админ шалгана уу.`,
          });
        } else {
          for (const e of due) {
            await deactivateEmployee(e.id, null, "TIMELY_MISSING");
            report.deactivated++;
          }
        }
      } else report.held = due.length;
    }

    report.message = complete
      ? `Синк амжилттай: ${report.fetched} ажилтан (${report.created} шинэ, ${report.updated} шинэчилсэн).`
      : `Синк дутуу (${invalid} буруу бичлэг эсвэл хоосон жагсаалт): мэдээллийг шинэчилсэн боловч хандалт цуцлаагүй.`;
    await prisma.syncRun.update({
      where: { id: run.id },
      data: {
        status: complete ? "SUCCESS" : "PARTIAL",
        complete,
        fetched: report.fetched,
        created: report.created,
        updated: report.updated,
        missing: report.missing,
        deactivated: report.deactivated,
        held: report.held,
        invalid,
        message: report.message,
        finishedAt: new Date(),
      },
    });
    if (complete) await setSetting("timely.lastSyncAt", now.toISOString());
    await audit(actorId, "EMPLOYEE_SYNC", "SYNC_RUN", run.id, { source, complete, fetched: report.fetched, created: report.created, deactivated: report.deactivated, held: report.held });
    return report;
  } catch (e) {
    await prisma.syncRun.update({ where: { id: run.id }, data: { status: "FAILED", message: "Дотоод алдаа", finishedAt: new Date() } });
    throw e;
  } finally {
    await releaseLock(lock).catch(() => {});
  }
}

/** Automatic sync is due (admin switch on, env allows it, interval elapsed since the last attempt). */
export async function autoSyncDue(now = new Date()): Promise<boolean> {
  const s = await getSettings();
  if (s["sync.autoEnabled"] !== "true" || !syncAllowed().ok) return false;
  const minutes = intSetting(s["sync.intervalMinutes"], 15, 5, 7 * 24 * 60);
  const last = await prisma.syncRun.findFirst({ where: { kind: "EMPLOYEES" }, orderBy: { startedAt: "desc" } });
  return !last || last.startedAt.getTime() <= now.getTime() - minutes * 60_000;
}
