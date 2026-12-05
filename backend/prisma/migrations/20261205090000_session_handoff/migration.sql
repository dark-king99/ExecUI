-- CreateTable
CREATE TABLE "SessionHandoff" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionHandoff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SessionHandoff_codeHash_key" ON "SessionHandoff"("codeHash");

-- CreateIndex
CREATE INDEX "SessionHandoff_expiresAt_idx" ON "SessionHandoff"("expiresAt");

