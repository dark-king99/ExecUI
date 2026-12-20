-- Which version of the Terms a person accepted, and when. Empty for accounts
-- created before sign-up asked, and for people an identity provider created.
ALTER TABLE "User" ADD COLUMN "termsVersion" TEXT;
ALTER TABLE "User" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
ALTER TABLE "SignupVerification" ADD COLUMN "termsVersion" TEXT;
ALTER TABLE "SignupVerification" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
