-- Watched services, their daily availability, and the team's network documents.
CREATE TABLE "NetworkService" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "target" DOUBLE PRECISION NOT NULL DEFAULT 99.5,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "failures" INTEGER NOT NULL DEFAULT 0,
    "lastCheckedAt" TIMESTAMP(3),
    "lastLatencyMs" INTEGER,
    "lastError" TEXT,
    "certExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NetworkService_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NetworkService_tenantId_idx" ON "NetworkService"("tenantId");
CREATE INDEX "NetworkService_enabled_lastCheckedAt_idx" ON "NetworkService"("enabled", "lastCheckedAt");
ALTER TABLE "NetworkService" ADD CONSTRAINT "NetworkService_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "NetworkServiceDay" (
    "serviceId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "checks" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "NetworkServiceDay_pkey" PRIMARY KEY ("serviceId", "day")
);
CREATE INDEX "NetworkServiceDay_tenantId_idx" ON "NetworkServiceDay"("tenantId");
ALTER TABLE "NetworkServiceDay" ADD CONSTRAINT "NetworkServiceDay_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NetworkServiceDay" ADD CONSTRAINT "NetworkServiceDay_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "NetworkService"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "NetworkDoc" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Runbook',
    "body" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NetworkDoc_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NetworkDoc_tenantId_idx" ON "NetworkDoc"("tenantId");
ALTER TABLE "NetworkDoc" ADD CONSTRAINT "NetworkDoc_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
