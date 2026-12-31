ALTER TABLE "RefundRequest"
  ADD COLUMN IF NOT EXISTS "providerRefundReference" TEXT;

UPDATE "RefundRequest"
SET "providerRefundReference" = "paddleRefundReference"
WHERE "providerRefundReference" IS NULL
  AND "paddleRefundReference" IS NOT NULL;

ALTER TABLE "RefundRequest"
  DROP COLUMN IF EXISTS "paddleRefundReference";

CREATE TABLE IF NOT EXISTS "BillingCustomer" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "tenantId" TEXT NOT NULL UNIQUE,
  "userId" TEXT,
  "provider" TEXT NOT NULL,
  "providerCustomerId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT,
  "billingAddress" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingCustomer_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "BillingCustomer_provider_providerCustomerId_idx"
  ON "BillingCustomer"("provider", "providerCustomerId");

CREATE TABLE IF NOT EXISTS "BillingSubscription" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "organizationId" TEXT NOT NULL,
  "billingCustomerId" TEXT,
  "planId" TEXT NOT NULL,
  "priceId" TEXT,
  "provider" TEXT NOT NULL,
  "providerSubscriptionId" TEXT NOT NULL UNIQUE,
  "status" TEXT NOT NULL,
  "billingInterval" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "amount" INTEGER NOT NULL,
  "startDate" TIMESTAMP(3),
  "currentPeriodStart" TIMESTAMP(3),
  "currentPeriodEnd" TIMESTAMP(3),
  "nextBillingDate" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingSubscription_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "BillingSubscription_organizationId_status_idx"
  ON "BillingSubscription"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "BillingSubscription_provider_providerSubscriptionId_idx"
  ON "BillingSubscription"("provider", "providerSubscriptionId");

CREATE TABLE IF NOT EXISTS "BillingPayment" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "organizationId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "provider" TEXT NOT NULL,
  "providerPaymentId" TEXT NOT NULL UNIQUE,
  "amount" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "status" TEXT NOT NULL,
  "paymentMethod" TEXT,
  "transactionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingPayment_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "BillingPayment_organizationId_status_transactionDate_idx"
  ON "BillingPayment"("organizationId", "status", "transactionDate");

CREATE TABLE IF NOT EXISTS "BillingInvoice" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "organizationId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "provider" TEXT NOT NULL,
  "providerInvoiceId" TEXT UNIQUE,
  "invoiceNumber" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "taxAmount" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL,
  "issueDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dueDate" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "pdfUrl" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingInvoice_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BillingInvoice_organizationId_invoiceNumber_key"
    UNIQUE ("organizationId", "invoiceNumber")
);

CREATE INDEX IF NOT EXISTS "BillingInvoice_organizationId_status_idx"
  ON "BillingInvoice"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "BillingAuditLog" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "organizationId" TEXT NOT NULL,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "previousValue" JSONB,
  "newValue" JSONB,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingAuditLog_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "BillingAuditLog_organizationId_createdAt_idx"
  ON "BillingAuditLog"("organizationId", "createdAt");
