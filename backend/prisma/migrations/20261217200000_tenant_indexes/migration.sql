-- Every screen filters by organization. Without these indexes the database reads
-- every organization's rows to answer, and slows down as customers are added.
CREATE INDEX "UserSession_tenantId_idx" ON "UserSession"("tenantId");
CREATE INDEX "AuditLog_tenantId_createdAt_idx" ON "AuditLog"("tenantId", "createdAt");
CREATE INDEX "Role_tenantId_idx" ON "Role"("tenantId");
CREATE INDEX "Contact_tenantId_createdAt_idx" ON "Contact"("tenantId", "createdAt");
CREATE INDEX "CrmServiceUsage_tenantId_createdAt_idx" ON "CrmServiceUsage"("tenantId", "createdAt");
CREATE INDEX "MarketingTodo_tenantId_createdAt_idx" ON "MarketingTodo"("tenantId", "createdAt");
CREATE INDEX "MarketingScheduleEvent_tenantId_createdAt_idx" ON "MarketingScheduleEvent"("tenantId", "createdAt");
CREATE INDEX "MarketingActivity_tenantId_idx" ON "MarketingActivity"("tenantId");
CREATE INDEX "NetworkAlert_tenantId_createdAt_idx" ON "NetworkAlert"("tenantId", "createdAt");
CREATE INDEX "NetworkIncident_tenantId_createdAt_idx" ON "NetworkIncident"("tenantId", "createdAt");
CREATE INDEX "NetworkChange_tenantId_createdAt_idx" ON "NetworkChange"("tenantId", "createdAt");
CREATE INDEX "NetworkBackup_tenantId_createdAt_idx" ON "NetworkBackup"("tenantId", "createdAt");
CREATE INDEX "NetworkServer_tenantId_createdAt_idx" ON "NetworkServer"("tenantId", "createdAt");
CREATE INDEX "NetworkUserRestriction_tenantId_createdAt_idx" ON "NetworkUserRestriction"("tenantId", "createdAt");
CREATE INDEX "FirewallRule_tenantId_createdAt_idx" ON "FirewallRule"("tenantId", "createdAt");
CREATE INDEX "MarketingCampaign_tenantId_createdAt_idx" ON "MarketingCampaign"("tenantId", "createdAt");
CREATE INDEX "MarketingAudience_tenantId_createdAt_idx" ON "MarketingAudience"("tenantId", "createdAt");
CREATE INDEX "MarketingExperiment_tenantId_createdAt_idx" ON "MarketingExperiment"("tenantId", "createdAt");
CREATE INDEX "BizTransaction_tenantId_createdAt_idx" ON "BizTransaction"("tenantId", "createdAt");
CREATE INDEX "BizTaxPlan_tenantId_createdAt_idx" ON "BizTaxPlan"("tenantId", "createdAt");
CREATE INDEX "BizInvestment_tenantId_createdAt_idx" ON "BizInvestment"("tenantId", "createdAt");
CREATE INDEX "BizSOP_tenantId_createdAt_idx" ON "BizSOP"("tenantId", "createdAt");
CREATE INDEX "BizGoal_tenantId_createdAt_idx" ON "BizGoal"("tenantId", "createdAt");
CREATE INDEX "BizMarketAnalysis_tenantId_createdAt_idx" ON "BizMarketAnalysis"("tenantId", "createdAt");
CREATE INDEX "BizProject_tenantId_createdAt_idx" ON "BizProject"("tenantId", "createdAt");
CREATE INDEX "BizTask_tenantId_createdAt_idx" ON "BizTask"("tenantId", "createdAt");
CREATE INDEX "MarketingAudienceMember_tenantId_idx" ON "MarketingAudienceMember"("tenantId");
