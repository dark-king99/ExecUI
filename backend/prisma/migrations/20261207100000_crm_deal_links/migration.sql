-- AlterTable
ALTER TABLE "CrmOpportunity" ADD COLUMN     "contactId" TEXT;

-- AlterTable
ALTER TABLE "CrmTask" ADD COLUMN     "opportunityId" TEXT;

-- CreateIndex
CREATE INDEX "CrmOpportunity_tenantId_contactId_idx" ON "CrmOpportunity"("tenantId", "contactId");

-- CreateIndex
CREATE INDEX "CrmTask_tenantId_opportunityId_idx" ON "CrmTask"("tenantId", "opportunityId");

-- AddForeignKey
ALTER TABLE "CrmTask" ADD CONSTRAINT "CrmTask_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "CrmOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmOpportunity" ADD CONSTRAINT "CrmOpportunity_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

