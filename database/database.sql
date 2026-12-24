-- =====================================================================
-- Mixel To-Do — MySQL / MariaDB өгөгдлийн сангийн анхны бүтэц
-- Үүсгэсэн: npm run db:sql  (prisma/migrations-аас автоматаар)
--
-- ХЭРЭГЛЭХ:
--   1. cPanel → MySQL Database Wizard: шинэ өгөгдлийн сан ба хэрэглэгч үүсгэнэ.
--   2. phpMyAdmin → тухайн (ХООСОН) сангаа сонгоно → Import → энэ файл.
--   3. .env дотор DATABASE_URL-ийг тохируулна.
--
-- Энэ файлд: хүснэгт, индекс, гадаад түлхүүр, үүргүүд (roles) ба
-- ИДЭВХГҮЙ автоматжуулалтын тохиргоо л байна. Ажилтан, нууц үг, API
-- түлхүүр, байгууллагын мэдээлэл БАЙХГҮЙ.
-- CREATE DATABASE / CREATE USER / DROP комманд агуулаагүй.
-- Шаардлага: MySQL 8.0+ эсвэл MariaDB 10.6+, utf8mb4, InnoDB.
-- =====================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- ---------------------------------------------------------------------
-- Migration: 20261222120000_mysql_baseline
-- ---------------------------------------------------------------------
-- CreateTable
CREATE TABLE `departments` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `timelyDivisionId` INTEGER NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `departments_name_key`(`name`),
    UNIQUE INDEX `departments_code_key`(`code`),
    UNIQUE INDEX `departments_timelyDivisionId_key`(`timelyDivisionId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `roles` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `roles_code_key`(`code`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employee_roles` (
    `employeeId` VARCHAR(191) NOT NULL,
    `roleId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `employee_roles_roleId_idx`(`roleId`),
    PRIMARY KEY (`employeeId`, `roleId`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `manager_scopes` (
    `employeeId` VARCHAR(191) NOT NULL,
    `departmentId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `manager_scopes_departmentId_idx`(`departmentId`),
    PRIMARY KEY (`employeeId`, `departmentId`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employees` (
    `id` VARCHAR(191) NOT NULL,
    `employeeCode` VARCHAR(191) NOT NULL,
    `fullName` VARCHAR(191) NOT NULL,
    `firstName` VARCHAR(191) NULL,
    `lastName` VARCHAR(191) NULL,
    `phone` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `loginName` VARCHAR(191) NULL,
    `departmentId` VARCHAR(191) NULL,
    `position` VARCHAR(191) NULL,
    `managerId` VARCHAR(191) NULL,
    `employmentStatus` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
    `dataSource` VARCHAR(191) NOT NULL DEFAULT 'MANUAL',
    `timelyEmployeeId` VARCHAR(191) NULL,
    `timelyStatusLabel` VARCHAR(191) NULL,
    `timelyLastSeenAt` DATETIME(3) NULL,
    `timelyMissingCount` INTEGER NOT NULL DEFAULT 0,
    `timelySyncedAt` DATETIME(3) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `accessSuspended` BOOLEAN NOT NULL DEFAULT false,
    `passwordHash` VARCHAR(191) NULL,
    `activatedAt` DATETIME(3) NULL,
    `failedLoginCount` INTEGER NOT NULL DEFAULT 0,
    `lockedUntil` DATETIME(3) NULL,
    `lastActivityAt` DATETIME(3) NULL,
    `deactivatedAt` DATETIME(3) NULL,
    `deactivationReason` VARCHAR(255) NULL,
    `assignable` BOOLEAN NOT NULL DEFAULT true,
    `notificationsEnabled` BOOLEAN NOT NULL DEFAULT true,
    `isTestParticipant` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `employees_employeeCode_key`(`employeeCode`),
    UNIQUE INDEX `employees_email_key`(`email`),
    UNIQUE INDEX `employees_loginName_key`(`loginName`),
    UNIQUE INDEX `employees_timelyEmployeeId_key`(`timelyEmployeeId`),
    INDEX `employees_departmentId_idx`(`departmentId`),
    INDEX `employees_isActive_employmentStatus_idx`(`isActive`, `employmentStatus`),
    INDEX `employees_managerId_idx`(`managerId`),
    INDEX `employees_fullName_idx`(`fullName`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sessions` (
    `id` VARCHAR(191) NOT NULL,
    `tokenHash` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `userAgent` VARCHAR(255) NULL,

    UNIQUE INDEX `sessions_tokenHash_key`(`tokenHash`),
    INDEX `sessions_employeeId_idx`(`employeeId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employee_invitations` (
    `id` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `codeHash` VARCHAR(191) NOT NULL,
    `purpose` VARCHAR(191) NOT NULL DEFAULT 'ACTIVATE',
    `createdById` VARCHAR(191) NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `revokedAt` DATETIME(3) NULL,
    `revokeReason` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `employee_invitations_codeHash_key`(`codeHash`),
    INDEX `employee_invitations_employeeId_idx`(`employeeId`),
    INDEX `employee_invitations_createdById_idx`(`createdById`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tasks` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `creatorId` VARCHAR(191) NOT NULL,
    `deadline` DATETIME(3) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` TEXT NULL,
    `completedAt` DATETIME(3) NULL,
    `isTest` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `tasks_code_key`(`code`),
    INDEX `tasks_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `tasks_deadline_idx`(`deadline`),
    INDEX `tasks_creatorId_idx`(`creatorId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `task_assignees` (
    `id` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'NEW',
    `dueAt` DATETIME(3) NULL,
    `acceptedAt` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `completionNote` TEXT NULL,
    `reviewStatus` VARCHAR(191) NULL,
    `reviewNote` TEXT NULL,
    `reviewedAt` DATETIME(3) NULL,
    `reviewedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `task_assignees_employeeId_status_idx`(`employeeId`, `status`),
    INDEX `task_assignees_status_dueAt_idx`(`status`, `dueAt`),
    UNIQUE INDEX `task_assignees_taskId_employeeId_key`(`taskId`, `employeeId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `task_events` (
    `id` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NOT NULL,
    `assigneeId` VARCHAR(191) NULL,
    `actorId` VARCHAR(191) NULL,
    `action` VARCHAR(191) NOT NULL,
    `fromStatus` VARCHAR(191) NULL,
    `toStatus` VARCHAR(191) NULL,
    `note` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `task_events_taskId_createdAt_idx`(`taskId`, `createdAt`),
    INDEX `task_events_actorId_idx`(`actorId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `requests` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL DEFAULT 'ISSUE',
    `body` TEXT NOT NULL,
    `requesterId` VARCHAR(191) NOT NULL,
    `recipientId` VARCHAR(191) NOT NULL,
    `taskId` VARCHAR(191) NULL,
    `assigneeId` VARCHAR(191) NULL,
    `requestedDueAt` DATETIME(3) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `decidedAt` DATETIME(3) NULL,
    `decidedById` VARCHAR(191) NULL,
    `decisionNote` TEXT NULL,
    `isTest` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `requests_code_key`(`code`),
    INDEX `requests_status_idx`(`status`),
    INDEX `requests_requesterId_idx`(`requesterId`),
    INDEX `requests_recipientId_status_idx`(`recipientId`, `status`),
    INDEX `requests_taskId_idx`(`taskId`),
    INDEX `requests_assigneeId_idx`(`assigneeId`),
    INDEX `requests_decidedById_idx`(`decidedById`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` VARCHAR(191) NOT NULL,
    `eventType` VARCHAR(191) NOT NULL,
    `source` VARCHAR(191) NOT NULL,
    `channel` VARCHAR(191) NOT NULL DEFAULT 'TIMELY',
    `employeeId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `body` TEXT NOT NULL,
    `templateKey` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'QUEUED',
    `statusNote` TEXT NULL,
    `dedupeKey` VARCHAR(191) NULL,
    `batchId` VARCHAR(191) NULL,
    `sendBatchId` VARCHAR(191) NULL,
    `idempotencyKey` VARCHAR(191) NULL,
    `entityType` VARCHAR(191) NULL,
    `entityId` VARCHAR(191) NULL,
    `scheduleId` VARCHAR(191) NULL,
    `automationKey` VARCHAR(191) NULL,
    `scheduledFor` DATETIME(3) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NULL,
    `lockedUntil` DATETIME(3) NULL,
    `retryable` BOOLEAN NOT NULL DEFAULT false,
    `httpStatus` INTEGER NULL,
    `providerId` VARCHAR(191) NULL,
    `recipientCount` INTEGER NULL,
    `duplicate` BOOLEAN NOT NULL DEFAULT false,
    `isSimulated` BOOLEAN NOT NULL DEFAULT false,
    `sentAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `notifications_dedupeKey_key`(`dedupeKey`),
    INDEX `notifications_eventType_createdAt_idx`(`eventType`, `createdAt`),
    INDEX `notifications_employeeId_createdAt_idx`(`employeeId`, `createdAt`),
    INDEX `notifications_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
    INDEX `notifications_sendBatchId_idx`(`sendBatchId`),
    INDEX `notifications_batchId_idx`(`batchId`),
    INDEX `notifications_scheduleId_idx`(`scheduleId`),
    INDEX `notifications_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `scheduled_notifications` (
    `id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `body` TEXT NOT NULL,
    `repeat` VARCHAR(191) NOT NULL DEFAULT 'ONCE',
    `timeOfDay` VARCHAR(5) NOT NULL,
    `weekdays` VARCHAR(20) NULL,
    `startDate` VARCHAR(10) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
    `nextRunAt` DATETIME(3) NULL,
    `lastRunAt` DATETIME(3) NULL,
    `runCount` INTEGER NOT NULL DEFAULT 0,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `scheduled_notifications_status_nextRunAt_idx`(`status`, `nextRunAt`),
    INDEX `scheduled_notifications_createdById_idx`(`createdById`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `scheduled_notification_recipients` (
    `scheduleId` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,

    INDEX `scheduled_notification_recipients_employeeId_idx`(`employeeId`),
    PRIMARY KEY (`scheduleId`, `employeeId`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `automation_rules` (
    `key` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `firstTime` VARCHAR(5) NULL,
    `secondTime` VARCHAR(5) NULL,
    `weekdays` VARCHAR(20) NOT NULL DEFAULT '1,2,3,4,5',
    `scope` VARCHAR(191) NOT NULL DEFAULT 'ALL',
    `departmentIds` TEXT NULL,
    `employeeIds` TEXT NULL,
    `title1` VARCHAR(255) NOT NULL,
    `body1` TEXT NOT NULL,
    `title2` VARCHAR(255) NULL,
    `body2` TEXT NULL,
    `lastRunAt` DATETIME(3) NULL,
    `lastRunStatus` VARCHAR(191) NULL,
    `lastRunSummary` TEXT NULL,
    `updatedById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_reminder_events` (
    `id` VARCHAR(191) NOT NULL,
    `ruleKey` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `workDate` VARCHAR(10) NOT NULL,
    `stage` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `reason` VARCHAR(191) NULL,
    `dedupeKey` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `attendance_reminder_events_workDate_idx`(`workDate`),
    INDEX `attendance_reminder_events_employeeId_idx`(`employeeId`),
    UNIQUE INDEX `attendance_reminder_events_ruleKey_employeeId_workDate_stage_key`(`ruleKey`, `employeeId`, `workDate`, `stage`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `timely_request_events` (
    `id` VARCHAR(191) NOT NULL,
    `requestKey` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NULL,
    `requestTypeCode` VARCHAR(191) NULL,
    `approverId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL,
    `reason` VARCHAR(191) NULL,
    `dedupeKey` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `timely_request_events_requestKey_key`(`requestKey`),
    INDEX `timely_request_events_employeeId_idx`(`employeeId`),
    INDEX `timely_request_events_approverId_idx`(`approverId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `job_locks` (
    `name` VARCHAR(191) NOT NULL,
    `owner` VARCHAR(191) NOT NULL,
    `lockedUntil` DATETIME(3) NOT NULL,
    `acquiredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`name`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `job_runs` (
    `id` VARCHAR(191) NOT NULL,
    `job` VARCHAR(191) NOT NULL,
    `trigger` VARCHAR(191) NOT NULL,
    `dryRun` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(191) NOT NULL DEFAULT 'RUNNING',
    `summary` TEXT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `job_runs_job_startedAt_idx`(`job`, `startedAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sync_runs` (
    `id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'EMPLOYEES',
    `source` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'RUNNING',
    `complete` BOOLEAN NOT NULL DEFAULT false,
    `fetched` INTEGER NOT NULL DEFAULT 0,
    `created` INTEGER NOT NULL DEFAULT 0,
    `updated` INTEGER NOT NULL DEFAULT 0,
    `missing` INTEGER NOT NULL DEFAULT 0,
    `deactivated` INTEGER NOT NULL DEFAULT 0,
    `held` INTEGER NOT NULL DEFAULT 0,
    `invalid` INTEGER NOT NULL DEFAULT 0,
    `message` TEXT NULL,
    `triggeredById` VARCHAR(191) NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `sync_runs_kind_startedAt_idx`(`kind`, `startedAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `integration_logs` (
    `id` VARCHAR(191) NOT NULL,
    `integration` VARCHAR(191) NOT NULL,
    `operation` VARCHAR(191) NOT NULL,
    `level` VARCHAR(191) NOT NULL,
    `message` TEXT NOT NULL,
    `httpStatus` INTEGER NULL,
    `durationMs` INTEGER NULL,
    `details` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `integration_logs_integration_createdAt_idx`(`integration`, `createdAt`),
    INDEX `integration_logs_level_createdAt_idx`(`level`, `createdAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `system_settings` (
    `key` VARCHAR(191) NOT NULL,
    `value` TEXT NOT NULL,
    `updatedById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `action` VARCHAR(191) NOT NULL,
    `entityType` VARCHAR(191) NOT NULL,
    `entityId` VARCHAR(191) NULL,
    `details` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_entityType_entityId_idx`(`entityType`, `entityId`),
    INDEX `audit_logs_createdAt_idx`(`createdAt`),
    INDEX `audit_logs_actorId_idx`(`actorId`),
    INDEX `audit_logs_action_idx`(`action`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `employee_roles` ADD CONSTRAINT `employee_roles_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employee_roles` ADD CONSTRAINT `employee_roles_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `manager_scopes` ADD CONSTRAINT `manager_scopes_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `manager_scopes` ADD CONSTRAINT `manager_scopes_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `departments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `departments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_managerId_fkey` FOREIGN KEY (`managerId`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employee_invitations` ADD CONSTRAINT `employee_invitations_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employee_invitations` ADD CONSTRAINT `employee_invitations_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_creatorId_fkey` FOREIGN KEY (`creatorId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_assignees` ADD CONSTRAINT `task_assignees_taskId_fkey` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_assignees` ADD CONSTRAINT `task_assignees_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_events` ADD CONSTRAINT `task_events_taskId_fkey` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_events` ADD CONSTRAINT `task_events_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `requests` ADD CONSTRAINT `requests_requesterId_fkey` FOREIGN KEY (`requesterId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `requests` ADD CONSTRAINT `requests_recipientId_fkey` FOREIGN KEY (`recipientId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `requests` ADD CONSTRAINT `requests_decidedById_fkey` FOREIGN KEY (`decidedById`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `requests` ADD CONSTRAINT `requests_taskId_fkey` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `requests` ADD CONSTRAINT `requests_assigneeId_fkey` FOREIGN KEY (`assigneeId`) REFERENCES `task_assignees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_scheduleId_fkey` FOREIGN KEY (`scheduleId`) REFERENCES `scheduled_notifications`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `scheduled_notifications` ADD CONSTRAINT `scheduled_notifications_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `scheduled_notification_recipients` ADD CONSTRAINT `scheduled_notification_recipients_scheduleId_fkey` FOREIGN KEY (`scheduleId`) REFERENCES `scheduled_notifications`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `scheduled_notification_recipients` ADD CONSTRAINT `scheduled_notification_recipients_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_reminder_events` ADD CONSTRAINT `attendance_reminder_events_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `timely_request_events` ADD CONSTRAINT `timely_request_events_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `timely_request_events` ADD CONSTRAINT `timely_request_events_approverId_fkey` FOREIGN KEY (`approverId`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;


-- Default configuration (no people, no passwords, no secrets).
-- Roles used by the application.
INSERT INTO `roles` (`id`, `code`, `name`) VALUES
    ('00000000-0000-4000-8000-000000000001', 'SYSTEM_ADMIN', 'Системийн админ'),
    ('00000000-0000-4000-8000-000000000002', 'MANAGER', 'Менежер'),
    ('00000000-0000-4000-8000-000000000003', 'EMPLOYEE', 'Ажилтан');

-- Automation rules. ALL DISABLED until an administrator turns them on.
INSERT INTO `automation_rules` (`key`, `enabled`, `firstTime`, `secondTime`, `weekdays`, `scope`, `departmentIds`, `employeeIds`, `title1`, `body1`, `title2`, `body2`, `updatedAt`) VALUES
    ('ATTENDANCE_CHECK_IN', false, '09:05', '09:20', '1,2,3,4,5', 'ALL', '[]', '[]',
     'Цаг бүртгэлийн сануулга', 'Таны ирсэн цаг бүртгэгдээгүй байна. Timely апп дээр цагаа шалгана уу.',
     'Цаг бүртгэлийн давтан сануулга', 'Таны ирсэн цаг бүртгэгдээгүй хэвээр байна. Цагийн бүртгэлээ шалгана уу.', CURRENT_TIMESTAMP(3)),
    ('ATTENDANCE_CHECK_OUT', false, '18:10', '18:30', '1,2,3,4,5', 'ALL', '[]', '[]',
     'Цаг бүртгэлийн сануулга', 'Таны явсан цаг бүртгэгдээгүй байна. Timely апп дээр цагаа шалгана уу.',
     'Цаг бүртгэлийн давтан сануулга', 'Таны явсан цаг бүртгэгдээгүй хэвээр байна. Цагийн бүртгэлээ шалгана уу.', CURRENT_TIMESTAMP(3)),
    ('TIMELY_REQUEST_NEW', false, NULL, NULL, '0,1,2,3,4,5,6', 'ALL', '[]', '[]',
     'Шинэ хүсэлт ирлээ', 'Танд шийдвэрлэх шинэ хүсэлт Timely-д ирлээ. Timely апп-аа шалгана уу.',
     NULL, NULL, CURRENT_TIMESTAMP(3));

-- ---------------------------------------------------------------------
-- Migration: 20261223120000_btgt_sales
-- ---------------------------------------------------------------------
-- CreateTable
CREATE TABLE `btgt_connection` (
    `id` VARCHAR(191) NOT NULL DEFAULT 'default',
    `status` VARCHAR(191) NOT NULL DEFAULT 'DISCONNECTED',
    `lastLoginAt` DATETIME(3) NULL,
    `lastCheckAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `lastSyncAt` DATETIME(3) NULL,
    `syncedThrough` VARCHAR(10) NULL,
    `sessionData` TEXT NULL,
    `sessionExpiresAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_sales_departments` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `btgt_sales_departments_name_key`(`name`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_sales_channels` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 100,
    `isSystem` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `btgt_sales_channels_code_key`(`code`),
    UNIQUE INDEX `btgt_sales_channels_name_key`(`name`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_employees` (
    `id` VARCHAR(191) NOT NULL,
    `externalKey` VARCHAR(191) NOT NULL,
    `externalId` VARCHAR(64) NULL,
    `name` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `btgt_employees_externalKey_key`(`externalKey`),
    INDEX `btgt_employees_employeeId_idx`(`employeeId`),
    INDEX `btgt_employees_name_idx`(`name`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_employee_assignments` (
    `id` VARCHAR(191) NOT NULL,
    `btgtEmployeeId` VARCHAR(191) NOT NULL,
    `channelId` VARCHAR(191) NULL,
    `departmentId` VARCHAR(191) NULL,
    `startDate` VARCHAR(10) NOT NULL,
    `endDate` VARCHAR(10) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `btgt_employee_assignments_btgtEmployeeId_startDate_idx`(`btgtEmployeeId`, `startDate`),
    INDEX `btgt_employee_assignments_channelId_idx`(`channelId`),
    INDEX `btgt_employee_assignments_departmentId_idx`(`departmentId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_customers` (
    `id` VARCHAR(191) NOT NULL,
    `externalKey` VARCHAR(191) NOT NULL,
    `externalId` VARCHAR(64) NULL,
    `code` VARCHAR(64) NULL,
    `name` VARCHAR(255) NOT NULL,
    `address` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `btgt_customers_externalKey_key`(`externalKey`),
    INDEX `btgt_customers_name_idx`(`name`),
    INDEX `btgt_customers_code_idx`(`code`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_customer_assignments` (
    `id` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `channelId` VARCHAR(191) NOT NULL,
    `startDate` VARCHAR(10) NOT NULL,
    `endDate` VARCHAR(10) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `btgt_customer_assignments_customerId_startDate_idx`(`customerId`, `startDate`),
    INDEX `btgt_customer_assignments_channelId_idx`(`channelId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_products` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `packageSize` DECIMAL(12, 3) NULL,
    `barcode` VARCHAR(64) NULL,
    `brand` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `btgt_products_code_key`(`code`),
    INDEX `btgt_products_name_idx`(`name`),
    INDEX `btgt_products_brand_idx`(`brand`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_shipments` (
    `id` VARCHAR(191) NOT NULL,
    `externalId` VARCHAR(64) NOT NULL,
    `sourceSalesId` VARCHAR(64) NULL,
    `salesperson` VARCHAR(191) NULL,
    `closedAt` DATETIME(3) NULL,
    `shipDate` VARCHAR(10) NULL,
    `orderAmount` DECIMAL(18, 2) NULL,
    `ton` DECIMAL(18, 3) NULL,
    `boxQty` DECIMAL(18, 3) NULL,
    `productQty` DECIMAL(18, 3) NULL,
    `deliveryAmount` DECIMAL(18, 2) NULL,
    `branch` VARCHAR(191) NULL,
    `closingEmployee` VARCHAR(191) NULL,
    `vehicle` VARCHAR(120) NULL,
    `distributor` VARCHAR(191) NULL,
    `driver` VARCHAR(191) NULL,
    `locked` BOOLEAN NULL,
    `detailPath` VARCHAR(1000) NULL,
    `links` TEXT NULL,
    `detailStatus` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `lastSyncedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `btgt_shipments_externalId_key`(`externalId`),
    INDEX `btgt_shipments_shipDate_idx`(`shipDate`),
    INDEX `btgt_shipments_branch_idx`(`branch`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_orders` (
    `id` VARCHAR(191) NOT NULL,
    `externalId` VARCHAR(64) NOT NULL,
    `shipmentId` VARCHAR(191) NULL,
    `invoiceNumber` VARCHAR(64) NULL,
    `customerId` VARCHAR(191) NULL,
    `orderTakerId` VARCHAR(191) NULL,
    `deliveryPersonId` VARCHAR(191) NULL,
    `orderDate` VARCHAR(10) NOT NULL,
    `invoiceAt` DATETIME(3) NULL,
    `paymentMethod` VARCHAR(64) NULL,
    `status` VARCHAR(64) NULL,
    `orderAmount` DECIMAL(18, 2) NULL,
    `deliveredAmount` DECIMAL(18, 2) NULL,
    `returnAmount` DECIMAL(18, 2) NULL,
    `invoiceAmount` DECIMAL(18, 2) NULL,
    `invoiceQty` DECIMAL(18, 3) NULL,
    `viewPath` VARCHAR(1000) NULL,
    `detailStatus` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `detailFetchedAt` DATETIME(3) NULL,
    `contentHash` VARCHAR(64) NULL,
    `lastError` VARCHAR(500) NULL,
    `customerChannelId` VARCHAR(191) NULL,
    `repChannelId` VARCHAR(191) NULL,
    `repDepartmentId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `btgt_orders_externalId_key`(`externalId`),
    INDEX `btgt_orders_orderDate_idx`(`orderDate`),
    INDEX `btgt_orders_shipmentId_idx`(`shipmentId`),
    INDEX `btgt_orders_customerId_orderDate_idx`(`customerId`, `orderDate`),
    INDEX `btgt_orders_orderTakerId_orderDate_idx`(`orderTakerId`, `orderDate`),
    INDEX `btgt_orders_deliveryPersonId_idx`(`deliveryPersonId`),
    INDEX `btgt_orders_customerChannelId_idx`(`customerChannelId`),
    INDEX `btgt_orders_repChannelId_idx`(`repChannelId`),
    INDEX `btgt_orders_invoiceNumber_idx`(`invoiceNumber`),
    INDEX `btgt_orders_detailStatus_idx`(`detailStatus`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_order_items` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `lineNo` INTEGER NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `packageSize` DECIMAL(12, 3) NULL,
    `boxQty` DECIMAL(18, 3) NULL,
    `looseQty` DECIMAL(18, 3) NULL,
    `totalQty` DECIMAL(18, 3) NOT NULL,
    `unitPrice` DECIMAL(18, 2) NULL,
    `lineTotal` DECIMAL(18, 2) NOT NULL,

    INDEX `btgt_order_items_productId_idx`(`productId`),
    UNIQUE INDEX `btgt_order_items_orderId_lineNo_key`(`orderId`, `lineNo`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_sync_jobs` (
    `id` VARCHAR(191) NOT NULL,
    `mode` VARCHAR(191) NOT NULL DEFAULT 'MANUAL',
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `stage` VARCHAR(191) NOT NULL DEFAULT 'QUEUED',
    `dateFrom` VARCHAR(10) NOT NULL,
    `dateTo` VARCHAR(10) NOT NULL,
    `shipmentsTotal` INTEGER NOT NULL DEFAULT 0,
    `shipmentsDone` INTEGER NOT NULL DEFAULT 0,
    `ordersFound` INTEGER NOT NULL DEFAULT 0,
    `ordersDone` INTEGER NOT NULL DEFAULT 0,
    `ordersFailed` INTEGER NOT NULL DEFAULT 0,
    `requests` INTEGER NOT NULL DEFAULT 0,
    `cancelRequested` BOOLEAN NOT NULL DEFAULT false,
    `lastError` VARCHAR(500) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `btgt_sync_jobs_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `btgt_sync_tasks` (
    `id` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `refId` VARCHAR(64) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `startedAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `btgt_sync_tasks_jobId_status_nextAttemptAt_idx`(`jobId`, `status`, `nextAttemptAt`),
    UNIQUE INDEX `btgt_sync_tasks_jobId_kind_refId_key`(`jobId`, `kind`, `refId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `btgt_employees` ADD CONSTRAINT `btgt_employees_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_employee_assignments` ADD CONSTRAINT `btgt_employee_assignments_btgtEmployeeId_fkey` FOREIGN KEY (`btgtEmployeeId`) REFERENCES `btgt_employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_employee_assignments` ADD CONSTRAINT `btgt_employee_assignments_channelId_fkey` FOREIGN KEY (`channelId`) REFERENCES `btgt_sales_channels`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_employee_assignments` ADD CONSTRAINT `btgt_employee_assignments_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `btgt_sales_departments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_customer_assignments` ADD CONSTRAINT `btgt_customer_assignments_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `btgt_customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_customer_assignments` ADD CONSTRAINT `btgt_customer_assignments_channelId_fkey` FOREIGN KEY (`channelId`) REFERENCES `btgt_sales_channels`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_orders` ADD CONSTRAINT `btgt_orders_shipmentId_fkey` FOREIGN KEY (`shipmentId`) REFERENCES `btgt_shipments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_orders` ADD CONSTRAINT `btgt_orders_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `btgt_customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_orders` ADD CONSTRAINT `btgt_orders_orderTakerId_fkey` FOREIGN KEY (`orderTakerId`) REFERENCES `btgt_employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_orders` ADD CONSTRAINT `btgt_orders_deliveryPersonId_fkey` FOREIGN KEY (`deliveryPersonId`) REFERENCES `btgt_employees`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_order_items` ADD CONSTRAINT `btgt_order_items_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `btgt_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_order_items` ADD CONSTRAINT `btgt_order_items_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `btgt_products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `btgt_sync_tasks` ADD CONSTRAINT `btgt_sync_tasks_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `btgt_sync_jobs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


-- Default BTGT sales channels (configuration, no business data)
INSERT INTO `btgt_sales_channels` (`id`, `code`, `name`, `sortOrder`, `isSystem`, `createdAt`) VALUES
  ('btgt-channel-zone', 'ZONE', 'Бүс', 10, false, CURRENT_TIMESTAMP(3)),
  ('btgt-channel-chain', 'CHAIN', 'Сүлжээ', 20, false, CURRENT_TIMESTAMP(3)),
  ('btgt-channel-market', 'MARKET', 'Зах', 30, false, CURRENT_TIMESTAMP(3)),
  ('btgt-channel-unclassified', 'UNCLASSIFIED', 'Ангилаагүй', 999, true, CURRENT_TIMESTAMP(3));

-- ---------------------------------------------------------------------
-- Migration: 20261224120000_pwa_push_inbox
-- ---------------------------------------------------------------------
-- AlterTable
ALTER TABLE `employees` ADD COLUMN `canResetAdminPasswords` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `mustChangePassword` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `passwordChangedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `notifications` ADD COLUMN `acceptedCount` INTEGER NULL,
    ADD COLUMN `deviceCount` INTEGER NULL,
    ADD COLUMN `inboxId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `scheduled_notifications` ADD COLUMN `category` VARCHAR(40) NULL,
    ADD COLUMN `channel` VARCHAR(191) NOT NULL DEFAULT 'TIMELY',
    ADD COLUMN `endDate` VARCHAR(10) NULL,
    ADD COLUMN `extraTimes` VARCHAR(60) NULL,
    ADD COLUMN `intervalMinutes` INTEGER NULL,
    ADD COLUMN `link` VARCHAR(300) NULL,
    ADD COLUMN `monthDays` VARCHAR(100) NULL;

-- CreateTable
CREATE TABLE `push_subscriptions` (
    `id` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NULL,
    `endpointHash` VARCHAR(64) NOT NULL,
    `endpoint` TEXT NOT NULL,
    `p256dh` VARCHAR(255) NOT NULL,
    `auth` VARCHAR(255) NOT NULL,
    `deviceLabel` VARCHAR(120) NULL,
    `userAgent` VARCHAR(255) NULL,
    `origin` VARCHAR(255) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `revokedAt` DATETIME(3) NULL,
    `revokeReason` VARCHAR(120) NULL,
    `failureCount` INTEGER NOT NULL DEFAULT 0,
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSuccessAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `push_subscriptions_endpointHash_key`(`endpointHash`),
    INDEX `push_subscriptions_employeeId_isActive_idx`(`employeeId`, `isActive`),
    INDEX `push_subscriptions_sessionId_idx`(`sessionId`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `inbox_notifications` (
    `id` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `body` TEXT NOT NULL,
    `category` VARCHAR(40) NOT NULL,
    `link` VARCHAR(300) NULL,
    `entityType` VARCHAR(20) NULL,
    `entityId` VARCHAR(191) NULL,
    `source` VARCHAR(20) NOT NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `readAt` DATETIME(3) NULL,
    `clickedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `inbox_notifications_dedupeKey_key`(`dedupeKey`),
    INDEX `inbox_notifications_employeeId_createdAt_idx`(`employeeId`, `createdAt`),
    INDEX `inbox_notifications_employeeId_readAt_idx`(`employeeId`, `readAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `notifications_inboxId_idx` ON `notifications`(`inboxId`);

-- CreateIndex
CREATE INDEX `notifications_channel_status_nextAttemptAt_idx` ON `notifications`(`channel`, `status`, `nextAttemptAt`);

-- AddForeignKey
ALTER TABLE `push_subscriptions` ADD CONSTRAINT `push_subscriptions_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `inbox_notifications` ADD CONSTRAINT `inbox_notifications_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------
-- Prisma migration baseline: the migrations above are recorded as applied,
-- so `npx prisma migrate deploy` will only run migrations added later.
-- ---------------------------------------------------------------------
CREATE TABLE `_prisma_migrations` (
    `id` VARCHAR(36) NOT NULL,
    `checksum` VARCHAR(64) NOT NULL,
    `finished_at` DATETIME(3) NULL,
    `migration_name` VARCHAR(255) NOT NULL,
    `logs` TEXT NULL,
    `rolled_back_at` DATETIME(3) NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `applied_steps_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `_prisma_migrations` (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`) VALUES
    ('6c76894d-7a7e-4f68-8529-40c409008196', 'a9a3ae545050e78ac9b9be9677e0b9e6ca392b8d35c189bdf8ec622539e3f6b6', CURRENT_TIMESTAMP(3), '20261222120000_mysql_baseline', NULL, NULL, CURRENT_TIMESTAMP(3), 1),
    ('d29b825b-616f-42d0-849e-e2e325e3053c', '3d24dd3431ab20ffb21d6a840a5b8248ba604529a3ec49894cc41945cc02642d', CURRENT_TIMESTAMP(3), '20261223120000_btgt_sales', NULL, NULL, CURRENT_TIMESTAMP(3), 1),
    ('696208ac-191f-45b0-87e1-c0dd1a230019', '1c7ba77107aca0a0bb812ea30fd0340524fce50eb6d67bf08aa5dc9aeaf1052f', CURRENT_TIMESTAMP(3), '20261224120000_pwa_push_inbox', NULL, NULL, CURRENT_TIMESTAMP(3), 1);
