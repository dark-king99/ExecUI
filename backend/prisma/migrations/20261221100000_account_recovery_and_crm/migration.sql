-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mfaRecoveryCodes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "company" TEXT,
ADD COLUMN     "jobTitle" TEXT,
ADD COLUMN     "partnerTier" TEXT,
ADD COLUMN     "partnerType" TEXT,
ADD COLUMN     "phone" TEXT;

-- AlterTable
ALTER TABLE "CrmOpportunity" ADD COLUMN     "closeReason" TEXT,
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "expectedCloseDate" DATE,
ADD COLUMN     "leadStatus" TEXT,
ADD COLUMN     "renewalDate" DATE;

-- AlterTable
ALTER TABLE "CrmSequence" ADD COLUMN     "stepList" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "CrmPlaybook" ADD COLUMN     "stepList" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "CrmResolution" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "votesAgainst" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "CrmResolutionVote" ADD COLUMN     "choice" TEXT NOT NULL DEFAULT 'for';

-- AlterTable
ALTER TABLE "NotificationPref" ADD COLUMN     "choices" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "CrmSequenceEnrollment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sequenceId" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "enrolledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmSequenceEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmSalesTarget" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmSalesTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordReset" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordReset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrmSequenceEnrollment_tenantId_idx" ON "CrmSequenceEnrollment"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "CrmSequenceEnrollment_sequenceId_opportunityId_key" ON "CrmSequenceEnrollment"("sequenceId", "opportunityId");

-- CreateIndex
CREATE UNIQUE INDEX "CrmSalesTarget_tenantId_scope_key" ON "CrmSalesTarget"("tenantId", "scope");

-- CreateIndex
CREATE UNIQUE INDEX "PasswordReset_tokenHash_key" ON "PasswordReset"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordReset_userId_createdAt_idx" ON "PasswordReset"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PasswordReset_expiresAt_idx" ON "PasswordReset"("expiresAt");

-- AddForeignKey
ALTER TABLE "CrmSequenceEnrollment" ADD CONSTRAINT "CrmSequenceEnrollment_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "CrmSequence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmSequenceEnrollment" ADD CONSTRAINT "CrmSequenceEnrollment_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "CrmOpportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmSalesTarget" ADD CONSTRAINT "CrmSalesTarget_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Deals closed before this release kept status "active", so won and lost totals
-- stayed at zero. Bring status in line with the stage and record when they closed.
UPDATE "CrmOpportunity" SET "status" = 'won',  "closedAt" = "updatedAt" WHERE "stage" = 'closed_won';
UPDATE "CrmOpportunity" SET "status" = 'lost', "closedAt" = "updatedAt" WHERE "stage" = 'closed_lost';
UPDATE "CrmOpportunity" SET "status" = 'active' WHERE "stage" NOT IN ('closed_won', 'closed_lost') AND "status" <> 'active';

-- Sample board resolutions were added to every workspace that opened the page.
-- Remove the ones nobody voted on; any with a vote are kept.
DELETE FROM "CrmResolution" r WHERE r."votes" = 0 AND r."title" IN (
  'Approve FY partner co-marketing budget',
  'Adopt updated partner data-sharing policy',
  'Certify two new implementation partners'
) AND NOT EXISTS (SELECT 1 FROM "CrmResolutionVote" v WHERE v."resolutionId" = r."id");

-- "Simulated" social posts were never sent anywhere. They go back to a status
-- that says so.
UPDATE "SocialPost" SET "status" = 'ready', "publishedAt" = NULL
WHERE "status" = 'published' AND "results"::text LIKE '%"simulated"%' AND "results"::text NOT LIKE '%"live"%';
