-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "actionId" TEXT,
ADD COLUMN     "consequences" TEXT,
ADD COLUMN     "executedAt" TIMESTAMP(3),
ADD COLUMN     "executionError" TEXT,
ADD COLUMN     "executionResult" JSONB,
ADD COLUMN     "executionStatus" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'record',
ADD COLUMN     "params" JSONB,
ADD COLUMN     "paramsHash" TEXT,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "riskLevel" INTEGER,
ADD COLUMN     "runId" TEXT;

-- CreateTable
CREATE TABLE "ExecAiPolicy" (
    "tenantId" TEXT NOT NULL,
    "writesSuspended" BOOLEAN NOT NULL DEFAULT false,
    "suspendedReason" TEXT,
    "suspendedById" TEXT,
    "suspendedAt" TIMESTAMP(3),
    "disabledModules" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requireApproval" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "approveModerate" BOOLEAN NOT NULL DEFAULT false,
    "twoPersonActions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "approverIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bulkLimit" INTEGER NOT NULL DEFAULT 10,
    "allowExternalComms" BOOLEAN NOT NULL DEFAULT true,
    "approvalTtlHours" INTEGER NOT NULL DEFAULT 72,
    "maxWritesPerRun" INTEGER NOT NULL DEFAULT 8,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExecAiPolicy_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "ExecAiExecution" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "runId" TEXT,
    "actionId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "riskLevel" INTEGER NOT NULL,
    "origin" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "approvalId" TEXT,
    "approverIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "paramsHash" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "resultRef" TEXT,
    "external" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ExecAiExecution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExecAiExecution_tenantId_createdAt_idx" ON "ExecAiExecution"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "ExecAiExecution_tenantId_userId_createdAt_idx" ON "ExecAiExecution"("tenantId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "ExecAiExecution_approvalId_idx" ON "ExecAiExecution"("approvalId");

-- CreateIndex
CREATE UNIQUE INDEX "ExecAiExecution_tenantId_idempotencyKey_key" ON "ExecAiExecution"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ApprovalRequest_tenantId_kind_executionStatus_idx" ON "ApprovalRequest"("tenantId", "kind", "executionStatus");

-- AddForeignKey
ALTER TABLE "ExecAiPolicy" ADD CONSTRAINT "ExecAiPolicy_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExecAiExecution" ADD CONSTRAINT "ExecAiExecution_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
