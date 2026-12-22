-- CreateTable
CREATE TABLE "employee_invitations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'REGISTER',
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

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventType" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "templateKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "statusNote" TEXT,
    "dedupeKey" TEXT,
    "batchId" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "notifications_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "notification_delivery_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "botMessageId" TEXT NOT NULL,
    "notificationId" TEXT,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_delivery_events_botMessageId_fkey" FOREIGN KEY ("botMessageId") REFERENCES "bot_messages" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "notification_schedules" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "checkType" TEXT NOT NULL,
    "isRecheck" BOOLEAN NOT NULL DEFAULT false,
    "time" TEXT NOT NULL,
    "weekdays" TEXT NOT NULL DEFAULT '1,2,3,4,5',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "clockIn" TEXT,
    "clockOut" TEXT,
    "hasRequests" BOOLEAN NOT NULL DEFAULT false,
    "onLeave" BOOLEAN NOT NULL DEFAULT false,
    "fetchedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "attendance_records_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "attendance_sync_runs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "scheduleKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "triggeredById" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME
);

-- CreateTable
CREATE TABLE "timely_mock_attendance" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "clockIn" TEXT,
    "clockOut" TEXT,
    "onLeave" BOOLEAN NOT NULL DEFAULT false,
    "hasRequest" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "timely_mock_attendance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "attendance_discrepancies" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "checkType" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "attendance_discrepancies_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "attendance_discrepancies_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "integration_logs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "integration" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "durationMs" INTEGER,
    "details" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_bot_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriberId" TEXT NOT NULL,
    "employeeId" TEXT,
    "channel" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "messageToken" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "errorCode" INTEGER,
    "retryable" BOOLEAN NOT NULL DEFAULT false,
    "purpose" TEXT NOT NULL DEFAULT 'CONVERSATION',
    "notificationId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" DATETIME,
    "lockedUntil" DATETIME,
    "billingStatus" INTEGER,
    "submittedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" DATETIME,
    "seenAt" DATETIME,
    CONSTRAINT "bot_messages_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "bot_messages_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notifications" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_bot_messages" ("channel", "createdAt", "deliveredAt", "employeeId", "entityId", "entityType", "error", "id", "kind", "messageToken", "payload", "seenAt", "status", "subscriberId", "text") SELECT "channel", "createdAt", "deliveredAt", "employeeId", "entityId", "entityType", "error", "id", "kind", "messageToken", "payload", "seenAt", "status", "subscriberId", "text" FROM "bot_messages";
DROP TABLE "bot_messages";
ALTER TABLE "new_bot_messages" RENAME TO "bot_messages";
CREATE UNIQUE INDEX "bot_messages_messageToken_key" ON "bot_messages"("messageToken");
CREATE INDEX "bot_messages_subscriberId_createdAt_idx" ON "bot_messages"("subscriberId", "createdAt");
CREATE INDEX "bot_messages_status_nextAttemptAt_idx" ON "bot_messages"("status", "nextAttemptAt");
CREATE INDEX "bot_messages_entityType_entityId_idx" ON "bot_messages"("entityType", "entityId");
CREATE INDEX "bot_messages_notificationId_idx" ON "bot_messages"("notificationId");
CREATE TABLE "new_employees" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeCode" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "departmentId" TEXT,
    "position" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "managerId" TEXT,
    "employmentStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
    "timelyEmployeeId" TEXT,
    "timelyFullTime" BOOLEAN,
    "timelySyncedAt" DATETIME,
    "attendanceReminders" BOOLEAN NOT NULL DEFAULT true,
    "isTestParticipant" BOOLEAN NOT NULL DEFAULT false,
    "passwordHash" TEXT,
    "lastActivityAt" DATETIME,
    "deactivatedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "employees_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "employees_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_employees" ("attendanceReminders", "createdAt", "departmentId", "email", "employeeCode", "fullName", "id", "isActive", "isTestParticipant", "passwordHash", "phone", "position", "timelyEmployeeId", "updatedAt") SELECT "attendanceReminders", "createdAt", "departmentId", "email", "employeeCode", "fullName", "id", "isActive", "isTestParticipant", "passwordHash", "phone", "position", "timelyEmployeeId", "updatedAt" FROM "employees";
DROP TABLE "employees";
ALTER TABLE "new_employees" RENAME TO "employees";
CREATE UNIQUE INDEX "employees_employeeCode_key" ON "employees"("employeeCode");
CREATE UNIQUE INDEX "employees_email_key" ON "employees"("email");
CREATE UNIQUE INDEX "employees_timelyEmployeeId_key" ON "employees"("timelyEmployeeId");
CREATE INDEX "employees_departmentId_idx" ON "employees"("departmentId");
CREATE INDEX "employees_isActive_idx" ON "employees"("isActive");
CREATE TABLE "new_viber_accounts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriberId" TEXT NOT NULL,
    "name" TEXT,
    "avatar" TEXT,
    "language" TEXT,
    "country" TEXT,
    "apiVersion" INTEGER,
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,
    "subscribed" BOOLEAN NOT NULL DEFAULT false,
    "employeeId" TEXT,
    "verifiedAt" DATETIME,
    "verifiedVia" TEXT,
    "failedCodeCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" DATETIME,
    "subscribedAt" DATETIME,
    "unsubscribedAt" DATETIME,
    "linkedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "viber_accounts_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_viber_accounts" ("apiVersion", "avatar", "country", "createdAt", "employeeId", "failedCodeCount", "id", "isSimulated", "language", "linkedAt", "lockedUntil", "name", "subscribed", "subscribedAt", "subscriberId", "unsubscribedAt", "updatedAt") SELECT "apiVersion", "avatar", "country", "createdAt", "employeeId", "failedCodeCount", "id", "isSimulated", "language", "linkedAt", "lockedUntil", "name", "subscribed", "subscribedAt", "subscriberId", "unsubscribedAt", "updatedAt" FROM "viber_accounts";
DROP TABLE "viber_accounts";
ALTER TABLE "new_viber_accounts" RENAME TO "viber_accounts";
CREATE UNIQUE INDEX "viber_accounts_subscriberId_key" ON "viber_accounts"("subscriberId");
CREATE UNIQUE INDEX "viber_accounts_employeeId_key" ON "viber_accounts"("employeeId");
CREATE TABLE "new_viber_webhook_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "subscriberId" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "messageToken" TEXT,
    "signatureValid" BOOLEAN NOT NULL,
    "payload" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" DATETIME,
    "processedAt" DATETIME,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_viber_webhook_events" ("createdAt", "dedupeKey", "error", "event", "id", "messageToken", "payload", "processedAt", "signatureValid", "source", "subscriberId") SELECT "createdAt", "dedupeKey", "error", "event", "id", "messageToken", "payload", "processedAt", "signatureValid", "source", "subscriberId" FROM "viber_webhook_events";
DROP TABLE "viber_webhook_events";
ALTER TABLE "new_viber_webhook_events" RENAME TO "viber_webhook_events";
CREATE UNIQUE INDEX "viber_webhook_events_dedupeKey_key" ON "viber_webhook_events"("dedupeKey");
CREATE INDEX "viber_webhook_events_status_createdAt_idx" ON "viber_webhook_events"("status", "createdAt");
CREATE INDEX "viber_webhook_events_subscriberId_createdAt_idx" ON "viber_webhook_events"("subscriberId", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "employee_invitations_codeHash_key" ON "employee_invitations"("codeHash");

-- CreateIndex
CREATE INDEX "employee_invitations_employeeId_idx" ON "employee_invitations"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupeKey_key" ON "notifications"("dedupeKey");

-- CreateIndex
CREATE INDEX "notifications_eventType_createdAt_idx" ON "notifications"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "notifications_employeeId_createdAt_idx" ON "notifications"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "notifications_status_idx" ON "notifications"("status");

-- CreateIndex
CREATE INDEX "notifications_batchId_idx" ON "notifications"("batchId");

-- CreateIndex
CREATE INDEX "notification_delivery_events_botMessageId_idx" ON "notification_delivery_events"("botMessageId");

-- CreateIndex
CREATE INDEX "notification_delivery_events_notificationId_idx" ON "notification_delivery_events"("notificationId");

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_key_key" ON "notification_templates"("key");

-- CreateIndex
CREATE UNIQUE INDEX "notification_schedules_key_key" ON "notification_schedules"("key");

-- CreateIndex
CREATE INDEX "attendance_records_date_idx" ON "attendance_records"("date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_records_employeeId_date_source_key" ON "attendance_records"("employeeId", "date", "source");

-- CreateIndex
CREATE INDEX "attendance_sync_runs_kind_startedAt_idx" ON "attendance_sync_runs"("kind", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "timely_mock_attendance_employeeId_date_key" ON "timely_mock_attendance"("employeeId", "date");

-- CreateIndex
CREATE INDEX "attendance_discrepancies_status_createdAt_idx" ON "attendance_discrepancies"("status", "createdAt");

-- CreateIndex
CREATE INDEX "integration_logs_integration_createdAt_idx" ON "integration_logs"("integration", "createdAt");

-- CreateIndex
CREATE INDEX "integration_logs_level_createdAt_idx" ON "integration_logs"("level", "createdAt");

-- ---- Data fixes (hand-written) ----
-- Old provider status "SENT" means Viber accepted the request: now "SUBMITTED".
UPDATE "bot_messages" SET "status" = 'SUBMITTED' WHERE "status" = 'SENT';
-- Callbacks stored before the durable inbox existed were already processed: never replay them.
UPDATE "viber_webhook_events" SET "status" = CASE WHEN "error" IS NOT NULL THEN 'FAILED' ELSE 'PROCESSED' END;
-- Accounts already linked (seeded simulator accounts) count as verified by seed.
UPDATE "viber_accounts" SET "verifiedAt" = "linkedAt", "verifiedVia" = 'SEED' WHERE "employeeId" IS NOT NULL;
