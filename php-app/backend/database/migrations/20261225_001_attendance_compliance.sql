-- Attendance compliance (PHP version only). NON-DESTRUCTIVE: creates new
-- tables if they do not exist; never drops, truncates, deletes or alters
-- existing tables or rows. Safe to run more than once.
-- Apply with:  php backend/cron/migrate.php      (or import in phpMyAdmin)

CREATE TABLE IF NOT EXISTS `schema_migrations` (
  `version` VARCHAR(191) NOT NULL,
  `appliedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`version`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Locally verified work schedules (Timely OpenAPI has no schedules).
CREATE TABLE IF NOT EXISTS `attendance_schedules` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `startTime` CHAR(5) NOT NULL,
  `endTime` CHAR(5) NOT NULL,
  `weekdays` VARCHAR(20) NOT NULL DEFAULT '1,2,3,4,5',
  `graceMinutes` INT NOT NULL DEFAULT 30,
  `checkoutWaitMinutes` INT NOT NULL DEFAULT 120,
  `isActive` TINYINT(1) NOT NULL DEFAULT 1,
  `createdById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- One verified schedule per employee. No row = SCHEDULE_NOT_VERIFIED (never a default).
CREATE TABLE IF NOT EXISTS `attendance_schedule_assignments` (
  `employeeId` VARCHAR(191) NOT NULL,
  `scheduleId` VARCHAR(191) NOT NULL,
  `verifiedById` VARCHAR(191) NULL,
  `verifiedAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`employeeId`),
  INDEX `attendance_schedule_assignments_scheduleId_idx` (`scheduleId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Evaluation results (read-only view of Timely data; nothing is written to Timely).
CREATE TABLE IF NOT EXISTS `attendance_compliance_results` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `workDate` CHAR(10) NOT NULL,
  `rule` VARCHAR(8) NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `detail` VARCHAR(500) NULL,
  `notifiedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `attendance_compliance_results_emp_date_rule_key` (`employeeId`, `workDate`, `rule`),
  INDEX `attendance_compliance_results_workDate_idx` (`workDate`),
  INDEX `attendance_compliance_results_status_idx` (`status`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
