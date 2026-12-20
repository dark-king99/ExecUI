-- Website banners and popups, and the snippet that shows them.
CREATE TABLE "MarketingWebCampaign" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "placement" TEXT NOT NULL DEFAULT 'banner',
    "pagePath" TEXT NOT NULL DEFAULT '*',
    "headline" TEXT NOT NULL,
    "body" TEXT,
    "buttonText" TEXT,
    "buttonUrl" TEXT,
    "versionB" JSONB,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "viewsA" INTEGER NOT NULL DEFAULT 0,
    "clicksA" INTEGER NOT NULL DEFAULT 0,
    "viewsB" INTEGER NOT NULL DEFAULT 0,
    "clicksB" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingWebCampaign_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MarketingWebCampaign_tenantId_status_idx" ON "MarketingWebCampaign"("tenantId", "status");
ALTER TABLE "MarketingWebCampaign" ADD CONSTRAINT "MarketingWebCampaign_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "MarketingWebSnippet" (
    "tenantId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "lastHost" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MarketingWebSnippet_pkey" PRIMARY KEY ("tenantId")
);
CREATE UNIQUE INDEX "MarketingWebSnippet_publicKey_key" ON "MarketingWebSnippet"("publicKey");
ALTER TABLE "MarketingWebSnippet" ADD CONSTRAINT "MarketingWebSnippet_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Posts called "published" although nothing was sent to any platform go back to
-- being ready to post. The text is untouched.
UPDATE "SocialPost" SET "status" = 'ready', "publishedAt" = NULL, "results" = '{}'
WHERE "status" IN ('published', 'publishing', 'failed')
  AND NOT jsonb_path_exists("results", '$.* ? (@.ok == true && @.mode == "live")');

-- Messages a person logs are real. Earlier made-up samples keep their mark and
-- stay hidden.
ALTER TABLE "SocialEngagement" ALTER COLUMN "simulated" SET DEFAULT false;
