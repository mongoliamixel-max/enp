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

