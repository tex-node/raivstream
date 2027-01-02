-- Class credit pools. Additive and safe to run twice: four new tables, one new enum value, one nullable column.
ALTER TYPE "CreditTxType" ADD VALUE IF NOT EXISTS 'TRANSFER';

ALTER TABLE "creative_production_runs" ADD COLUMN IF NOT EXISTS "payWith" TEXT;

CREATE TABLE IF NOT EXISTS "academy_credit_pools" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "balance" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "academy_credit_pools_pkey" PRIMARY KEY ("id"),
    -- The database refuses an overdrawn pool even if the code is wrong.
    CONSTRAINT "academy_credit_pools_balance_check" CHECK ("balance" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "academy_credit_pools_classId_key" ON "academy_credit_pools"("classId");
CREATE INDEX IF NOT EXISTS "academy_credit_pools_ownerId_idx" ON "academy_credit_pools"("ownerId");

CREATE TABLE IF NOT EXISTS "academy_credit_allowances" (
    "id" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "creditLimit" INTEGER NOT NULL DEFAULT 0,
    "used" INTEGER NOT NULL DEFAULT 0,
    "resetAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "academy_credit_allowances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "academy_credit_allowances_check" CHECK ("creditLimit" >= 0 AND "used" >= 0),
    CONSTRAINT "academy_credit_allowances_poolId_fkey" FOREIGN KEY ("poolId") REFERENCES "academy_credit_pools"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "academy_credit_allowances_poolId_studentId_key" ON "academy_credit_allowances"("poolId", "studentId");
CREATE INDEX IF NOT EXISTS "academy_credit_allowances_studentId_idx" ON "academy_credit_allowances"("studentId");

CREATE TABLE IF NOT EXISTS "academy_credit_entries" (
    "id" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "balanceBefore" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "actorId" TEXT,
    "studentId" TEXT,
    "featureKey" TEXT,
    "description" TEXT,
    "referenceId" TEXT,
    "workId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "spendEntryId" TEXT,
    "refundedAmount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "academy_credit_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "academy_credit_entries_poolId_fkey" FOREIGN KEY ("poolId") REFERENCES "academy_credit_pools"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "academy_credit_entries_idempotencyKey_key" ON "academy_credit_entries"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "academy_credit_entries_poolId_createdAt_idx" ON "academy_credit_entries"("poolId", "createdAt");
CREATE INDEX IF NOT EXISTS "academy_credit_entries_studentId_referenceId_idx" ON "academy_credit_entries"("studentId", "referenceId");
CREATE INDEX IF NOT EXISTS "academy_credit_entries_spendEntryId_idx" ON "academy_credit_entries"("spendEntryId");

CREATE TABLE IF NOT EXISTS "academy_class_work" (
    "id" TEXT NOT NULL,
    "workId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "academy_class_work_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "academy_class_work_workId_key" ON "academy_class_work"("workId");
CREATE INDEX IF NOT EXISTS "academy_class_work_classId_studentId_idx" ON "academy_class_work"("classId", "studentId");
