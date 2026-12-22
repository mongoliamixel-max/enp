-- CreateTable
CREATE TABLE "manager_scopes" (
    "employeeId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("employeeId", "departmentId"),
    CONSTRAINT "manager_scopes_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "manager_scopes_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "task_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "assigneeId" TEXT,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "task_events_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "task_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL DEFAULT 'EMPLOYEES',
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "fetched" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "missing" INTEGER NOT NULL DEFAULT 0,
    "deactivated" INTEGER NOT NULL DEFAULT 0,
    "held" INTEGER NOT NULL DEFAULT 0,
    "invalid" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "triggeredById" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_departments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "timelyDivisionId" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_departments" ("code", "createdAt", "id", "name") SELECT "code", "createdAt", "id", "name" FROM "departments";
DROP TABLE "departments";
ALTER TABLE "new_departments" RENAME TO "departments";
CREATE UNIQUE INDEX "departments_name_key" ON "departments"("name");
CREATE UNIQUE INDEX "departments_code_key" ON "departments"("code");
CREATE UNIQUE INDEX "departments_timelyDivisionId_key" ON "departments"("timelyDivisionId");
CREATE TABLE "new_employee_invitations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'ACTIVATE',
    "createdById" TEXT,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "usedBySubscriberId" TEXT,
    "revokedAt" DATETIME,
    "revokeReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employee_invitations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "employee_invitations_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_employee_invitations" ("codeHash", "createdAt", "createdById", "employeeId", "expiresAt", "id", "purpose", "revokeReason", "revokedAt", "usedAt", "usedBySubscriberId") SELECT "codeHash", "createdAt", "createdById", "employeeId", "expiresAt", "id", "purpose", "revokeReason", "revokedAt", "usedAt", "usedBySubscriberId" FROM "employee_invitations";
DROP TABLE "employee_invitations";
ALTER TABLE "new_employee_invitations" RENAME TO "employee_invitations";
CREATE UNIQUE INDEX "employee_invitations_codeHash_key" ON "employee_invitations"("codeHash");
CREATE INDEX "employee_invitations_employeeId_idx" ON "employee_invitations"("employeeId");
CREATE TABLE "new_employees" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeCode" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "loginName" TEXT,
    "departmentId" TEXT,
    "position" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "managerId" TEXT,
    "employmentStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
    "dataSource" TEXT NOT NULL DEFAULT 'MANUAL',
    "timelyEmployeeId" TEXT,
    "timelyStatusLabel" TEXT,
    "timelyLastSeenAt" DATETIME,
    "timelyMissingCount" INTEGER NOT NULL DEFAULT 0,
    "timelySyncedAt" DATETIME,
    "passwordHash" TEXT,
    "activatedAt" DATETIME,
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" DATETIME,
    "lastActivityAt" DATETIME,
    "deactivatedAt" DATETIME,
    "deactivationReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "timelyFullTime" BOOLEAN,
    "attendanceReminders" BOOLEAN NOT NULL DEFAULT true,
    "isTestParticipant" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "employees_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "employees_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_employees" ("attendanceReminders", "createdAt", "deactivatedAt", "departmentId", "email", "employeeCode", "employmentStatus", "fullName", "id", "isActive", "isTestParticipant", "lastActivityAt", "managerId", "passwordHash", "phone", "position", "timelyEmployeeId", "timelyFullTime", "timelySyncedAt", "updatedAt") SELECT "attendanceReminders", "createdAt", "deactivatedAt", "departmentId", "email", "employeeCode", "employmentStatus", "fullName", "id", "isActive", "isTestParticipant", "lastActivityAt", "managerId", "passwordHash", "phone", "position", "timelyEmployeeId", "timelyFullTime", "timelySyncedAt", "updatedAt" FROM "employees";
DROP TABLE "employees";
ALTER TABLE "new_employees" RENAME TO "employees";
CREATE UNIQUE INDEX "employees_employeeCode_key" ON "employees"("employeeCode");
CREATE UNIQUE INDEX "employees_email_key" ON "employees"("email");
CREATE UNIQUE INDEX "employees_loginName_key" ON "employees"("loginName");
CREATE UNIQUE INDEX "employees_timelyEmployeeId_key" ON "employees"("timelyEmployeeId");
CREATE INDEX "employees_departmentId_idx" ON "employees"("departmentId");
CREATE INDEX "employees_isActive_idx" ON "employees"("isActive");
CREATE INDEX "employees_managerId_idx" ON "employees"("managerId");
CREATE TABLE "new_notifications" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventType" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'LEGACY',
    "employeeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "templateKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "statusNote" TEXT,
    "dedupeKey" TEXT,
    "batchId" TEXT,
    "sendBatchId" TEXT,
    "idempotencyKey" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" DATETIME,
    "lockedUntil" DATETIME,
    "retryable" BOOLEAN NOT NULL DEFAULT false,
    "httpStatus" INTEGER,
    "providerId" TEXT,
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,
    "sentAt" DATETIME,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "notifications_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_notifications" ("batchId", "body", "createdAt", "createdById", "dedupeKey", "employeeId", "eventType", "id", "source", "status", "statusNote", "templateKey", "title", "updatedAt") SELECT "batchId", "body", "createdAt", "createdById", "dedupeKey", "employeeId", "eventType", "id", "source", "status", "statusNote", "templateKey", "title", "updatedAt" FROM "notifications";
DROP TABLE "notifications";
ALTER TABLE "new_notifications" RENAME TO "notifications";
CREATE UNIQUE INDEX "notifications_dedupeKey_key" ON "notifications"("dedupeKey");
CREATE INDEX "notifications_eventType_createdAt_idx" ON "notifications"("eventType", "createdAt");
CREATE INDEX "notifications_employeeId_createdAt_idx" ON "notifications"("employeeId", "createdAt");
CREATE INDEX "notifications_status_nextAttemptAt_idx" ON "notifications"("status", "nextAttemptAt");
CREATE INDEX "notifications_sendBatchId_idx" ON "notifications"("sendBatchId");
CREATE INDEX "notifications_batchId_idx" ON "notifications"("batchId");
CREATE TABLE "new_requests" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'ISSUE',
    "body" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "taskId" TEXT,
    "assigneeId" TEXT,
    "requestedDueAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedAt" DATETIME,
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "requests_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "requests_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "requests_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "task_assignees" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_requests" ("body", "code", "createdAt", "decidedAt", "id", "isTest", "recipientId", "requesterId", "status", "type", "updatedAt") SELECT "body", "code", "createdAt", "decidedAt", "id", "isTest", "recipientId", "requesterId", "status", "type", "updatedAt" FROM "requests";
DROP TABLE "requests";
ALTER TABLE "new_requests" RENAME TO "requests";
CREATE UNIQUE INDEX "requests_code_key" ON "requests"("code");
CREATE INDEX "requests_status_idx" ON "requests"("status");
CREATE INDEX "requests_requesterId_idx" ON "requests"("requesterId");
CREATE INDEX "requests_recipientId_status_idx" ON "requests"("recipientId", "status");
CREATE INDEX "requests_taskId_idx" ON "requests"("taskId");
CREATE TABLE "new_sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tokenHash" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userAgent" TEXT,
    CONSTRAINT "sessions_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_sessions" ("createdAt", "employeeId", "expiresAt", "id", "tokenHash", "userAgent") SELECT "createdAt", "employeeId", "expiresAt", "id", "tokenHash", "userAgent" FROM "sessions";
DROP TABLE "sessions";
ALTER TABLE "new_sessions" RENAME TO "sessions";
CREATE UNIQUE INDEX "sessions_tokenHash_key" ON "sessions"("tokenHash");
CREATE INDEX "sessions_employeeId_idx" ON "sessions"("employeeId");
CREATE TABLE "new_task_assignees" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "dueAt" DATETIME,
    "respondedAt" DATETIME,
    "acceptedAt" DATETIME,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "completionNote" TEXT,
    "reviewStatus" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" DATETIME,
    "reviewedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "task_assignees_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "task_assignees_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_task_assignees" ("completedAt", "createdAt", "employeeId", "id", "respondedAt", "status", "taskId") SELECT "completedAt", "createdAt", "employeeId", "id", "respondedAt", "status", "taskId" FROM "task_assignees";
DROP TABLE "task_assignees";
ALTER TABLE "new_task_assignees" RENAME TO "task_assignees";
CREATE INDEX "task_assignees_employeeId_status_idx" ON "task_assignees"("employeeId", "status");
CREATE INDEX "task_assignees_status_dueAt_idx" ON "task_assignees"("status", "dueAt");
CREATE UNIQUE INDEX "task_assignees_taskId_employeeId_key" ON "task_assignees"("taskId", "employeeId");
CREATE TABLE "new_tasks" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "creatorId" TEXT NOT NULL,
    "deadline" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "cancelledAt" DATETIME,
    "cancelReason" TEXT,
    "completedAt" DATETIME,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "tasks_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_tasks" ("code", "completedAt", "createdAt", "creatorId", "deadline", "description", "id", "isTest", "status", "title", "updatedAt") SELECT "code", "completedAt", "createdAt", "creatorId", "deadline", "description", "id", "isTest", "status", "title", "updatedAt" FROM "tasks";
DROP TABLE "tasks";
ALTER TABLE "new_tasks" RENAME TO "tasks";
CREATE UNIQUE INDEX "tasks_code_key" ON "tasks"("code");
CREATE INDEX "tasks_status_idx" ON "tasks"("status");
CREATE INDEX "tasks_deadline_idx" ON "tasks"("deadline");
CREATE INDEX "tasks_creatorId_idx" ON "tasks"("creatorId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "manager_scopes_departmentId_idx" ON "manager_scopes"("departmentId");

-- CreateIndex
CREATE INDEX "task_events_taskId_createdAt_idx" ON "task_events"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "sync_runs_kind_startedAt_idx" ON "sync_runs"("kind", "startedAt");

-- =====================================================================
-- Mixel To-Do data migration. No business rows are deleted.
-- Legacy chatbot tables (viber_*, bot_messages, polls, messages, attendance_*)
-- are left untouched so existing data stays available.
-- =====================================================================

-- Roles: SYSTEM_ADMIN | MANAGER | EMPLOYEE
INSERT OR IGNORE INTO "roles" ("id", "code", "name") VALUES ('role-system-admin', 'SYSTEM_ADMIN', 'Системийн админ');
INSERT OR IGNORE INTO "roles" ("id", "code", "name") VALUES ('role-manager', 'MANAGER', 'Менежер');
INSERT OR IGNORE INTO "roles" ("id", "code", "name") VALUES ('role-employee', 'EMPLOYEE', 'Ажилтан');
UPDATE "roles" SET "name" = 'Системийн админ' WHERE "code" = 'SYSTEM_ADMIN';
UPDATE "roles" SET "name" = 'Менежер' WHERE "code" = 'MANAGER';
UPDATE "roles" SET "name" = 'Ажилтан' WHERE "code" = 'EMPLOYEE';

-- SUPER_ADMIN -> SYSTEM_ADMIN
INSERT OR IGNORE INTO "employee_roles" ("employeeId", "roleId", "createdAt")
SELECT DISTINCT er."employeeId", (SELECT "id" FROM "roles" WHERE "code" = 'SYSTEM_ADMIN'), CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "employee_roles" er JOIN "roles" r ON r."id" = er."roleId" WHERE r."code" = 'SUPER_ADMIN';

-- SUPER_ADMIN, DIRECTOR, HR, DEPARTMENT_MANAGER, SUPERVISOR -> MANAGER
INSERT OR IGNORE INTO "employee_roles" ("employeeId", "roleId", "createdAt")
SELECT DISTINCT er."employeeId", (SELECT "id" FROM "roles" WHERE "code" = 'MANAGER'), CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "employee_roles" er JOIN "roles" r ON r."id" = er."roleId"
WHERE r."code" IN ('SUPER_ADMIN', 'DIRECTOR', 'HR', 'DEPARTMENT_MANAGER', 'SUPERVISOR');

-- Every employee is an EMPLOYEE
INSERT OR IGNORE INTO "employee_roles" ("employeeId", "roleId", "createdAt")
SELECT e."id", (SELECT "id" FROM "roles" WHERE "code" = 'EMPLOYEE'), CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) FROM "employees" e;

-- Manager scopes: former org-wide roles get every department ...
INSERT OR IGNORE INTO "manager_scopes" ("employeeId", "departmentId", "createdAt")
SELECT DISTINCT er."employeeId", d."id", CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "employee_roles" er JOIN "roles" r ON r."id" = er."roleId" CROSS JOIN "departments" d
WHERE r."code" IN ('SUPER_ADMIN', 'DIRECTOR');
-- ... other managers get their own department.
INSERT OR IGNORE INTO "manager_scopes" ("employeeId", "departmentId", "createdAt")
SELECT DISTINCT er."employeeId", e."departmentId", CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "employee_roles" er JOIN "roles" r ON r."id" = er."roleId" JOIN "employees" e ON e."id" = er."employeeId"
WHERE r."code" IN ('HR', 'DEPARTMENT_MANAGER', 'SUPERVISOR', 'MANAGER') AND e."departmentId" IS NOT NULL;

-- Record the remap, then retire the old role codes (access was preserved above).
INSERT INTO "audit_logs" ("id", "actorId", "action", "entityType", "entityId", "details", "createdAt")
SELECT 'migration-mixel-roles', NULL, 'MIGRATION_ROLES_REMAPPED', 'ROLE', NULL,
       '{"from":"' || COALESCE(group_concat(r."code" || ':' || er."employeeId", ','), '') || '"}',
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "employee_roles" er JOIN "roles" r ON r."id" = er."roleId"
WHERE r."code" NOT IN ('SYSTEM_ADMIN', 'MANAGER', 'EMPLOYEE');
DELETE FROM "employee_roles" WHERE "roleId" IN (SELECT "id" FROM "roles" WHERE "code" NOT IN ('SYSTEM_ADMIN', 'MANAGER', 'EMPLOYEE'));
DELETE FROM "roles" WHERE "code" NOT IN ('SYSTEM_ADMIN', 'MANAGER', 'EMPLOYEE');

-- Tasks: OPEN/DONE -> ACTIVE (per-person progress lives on task_assignees)
UPDATE "tasks" SET "status" = 'ACTIVE' WHERE "status" IN ('OPEN', 'DONE');
UPDATE "task_assignees" SET
  "status" = CASE "status" WHEN 'PENDING' THEN 'NEW' WHEN 'REJECTED' THEN 'CANCELLED' ELSE "status" END,
  "acceptedAt" = CASE WHEN "status" IN ('ACCEPTED', 'DONE') THEN "respondedAt" ELSE NULL END,
  "dueAt" = (SELECT t."deadline" FROM "tasks" t WHERE t."id" = "task_assignees"."taskId"),
  "updatedAt" = "createdAt";

-- Requests: the old generic type becomes a work issue
UPDATE "requests" SET "type" = 'ISSUE' WHERE "type" NOT IN ('EXTEND_DEADLINE', 'CHANGE_TASK', 'ISSUE');

-- Accounts that already have a password are considered activated
UPDATE "employees" SET "activatedAt" = "createdAt" WHERE "passwordHash" IS NOT NULL;
