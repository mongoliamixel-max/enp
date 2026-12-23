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
