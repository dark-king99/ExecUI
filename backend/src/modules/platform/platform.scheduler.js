/**
 * SUL TECH's own daily jobs, across the whole platform.
 *
 *   • General totals for product analytics: how many people and organizations
 *     used ExecUI, and how many organizations subscribe to each plan. Counted here from our own records and sent as bare numbers,
 *     so the charts never need to know who anyone is.
 *   • Newsletter upkeep.
 *   • Encrypting two-factor secrets saved before they were encrypted.
 *
 * Runs a minute after start and then daily, because a server that is redeployed
 * often might never reach a 24-hour mark. Charts read the day's highest value,
 * so running twice in a day changes nothing.
 */
import prisma from "../../config/database.js";
import { capture, jobFailed } from "../../lib/analytics.js";
import { runUnscoped } from "../../lib/tenantContext.js";
import { isSealed, sealText } from "../../lib/secrets.js";
import { CUSTOM, PLANS } from "../billing/plans.config.js";
import { newsletterUpkeep } from "../newsletter/newsletter.service.js";

export async function platformTotals(now = new Date()) {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  // A sign-in lasts a day by default, so anyone active this week has a session from it.
  const [[active], people, companies, subscribed] = await Promise.all([
    prisma.$queryRaw`SELECT COUNT(DISTINCT "userId")::int AS people, COUNT(DISTINCT "tenantId")::int AS companies
                     FROM "UserSession" WHERE "startedAt" >= ${since}`,
    prisma.user.count({ where: { isActive: true } }),
    prisma.tenant.count(),
    // The subscription id is cleared when a subscription is cancelled. Companies
    // in the free trial have one, so they count; early free accounts do not.
    prisma.tenant.groupBy({ by: ["plan"], where: { providerSubscriptionId: { not: null } }, _count: { _all: true } }),
  ]);
  const onPlan = Object.fromEntries(subscribed.map((row) => [row.plan, row._count._all]));
  return {
    active_people_7d: active.people,
    active_companies_7d: active.companies,
    people_total: people,
    companies_total: companies,
    companies_subscribed: subscribed.reduce((sum, row) => sum + row._count._all, 0),
    // Every plan is sent, including zeros, so its line on a chart can fall to 0.
    ...Object.fromEntries([...PLANS, CUSTOM].map(({ id }) => [`subscribed_${id}`, onPlan[id] ?? 0])),
  };
}

export async function encryptOldMfaSecrets() {
  const users = await prisma.user.findMany({ where: { mfaSecret: { not: null } }, select: { id: true, mfaSecret: true } });
  for (const u of users) {
    if (isSealed(u.mfaSecret)) continue;
    // Only if unchanged meanwhile: the person may be setting up a new one.
    await prisma.user.updateMany({ where: { id: u.id, mfaSecret: u.mfaSecret }, data: { mfaSecret: sealText(u.mfaSecret) } });
  }
}

const JOBS = {
  platform_totals: async () => capture("platform_totals", await platformTotals()),
  newsletter_upkeep: newsletterUpkeep,
  mfa_secret_encryption: encryptOldMfaSecrets,
};

export async function runPlatformJobs() {
  for (const [name, job] of Object.entries(JOBS)) await runUnscoped(job).catch(jobFailed(name));
}

let first = null;
let daily = null;
export function startPlatformScheduler() {
  if (daily) return;
  first = setTimeout(runPlatformJobs, 60_000);
  daily = setInterval(runPlatformJobs, 86_400_000);
  first.unref?.();
  daily.unref?.();
}
export function stopPlatformScheduler() {
  clearTimeout(first);
  clearInterval(daily);
  first = daily = null;
}
