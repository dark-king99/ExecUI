-- Running more than one copy of the server: which copy runs a background job,
-- which copies are alive, and what the infrastructure checks last found.
CREATE TABLE "JobLease" (
    "name" TEXT NOT NULL,
    "owner" TEXT,
    "expiresAt" TIMESTAMP(3),
    "nextDueAt" TIMESTAMP(3),
    "lastStartedAt" TIMESTAMP(3),
    "lastFinishedAt" TIMESTAMP(3),
    "lastOkAt" TIMESTAMP(3),
    "lastError" TEXT,
    CONSTRAINT "JobLease_pkey" PRIMARY KEY ("name")
);
CREATE TABLE "ServerInstance" (
    "id" TEXT NOT NULL,
    "region" TEXT,
    "release" TEXT,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ServerInstance_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "InfraCheck" (
    "key" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "data" JSONB,
    "changedAt" TIMESTAMP(3) NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InfraCheck_pkey" PRIMARY KEY ("key")
);
CREATE TABLE "InfraEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InfraEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InfraEvent_createdAt_idx" ON "InfraEvent"("createdAt");
CREATE TABLE "BackupRun" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "objectKey" TEXT,
    "sizeBytes" INTEGER,
    "sha256" TEXT,
    "tableCounts" JSONB,
    "filesCopied" INTEGER,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "verification" TEXT,
    "verifyDetail" TEXT,
    CONSTRAINT "BackupRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BackupRun_startedAt_idx" ON "BackupRun"("startedAt");
