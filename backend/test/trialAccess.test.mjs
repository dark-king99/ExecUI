import assert from "node:assert/strict";
import test from "node:test";
import { TRIAL_DURATION_DAYS, accessBlockReason, hasProviderTrialPeriod, hasPlanAccess, trialDurationDays, trialEndsAtFrom, trialPeriodDays } from "../src/modules/billing/trial.config.js";

test("trial access lasts 14 days", () => {
  const startedAt = new Date("2026-10-21T12:00:00.000Z");
  assert.equal(TRIAL_DURATION_DAYS, 14);
  assert.equal(trialEndsAtFrom(startedAt).toISOString(), "2026-11-04T12:00:00.000Z");
});

test("trial duration follows the selected plan", () => {
  const startedAt = new Date("2026-10-21T12:00:00.000Z");
  assert.equal(trialDurationDays("starter"), 14);
  assert.equal(trialDurationDays("standard"), 14);
  assert.equal(trialDurationDays("premium"), 30);
  assert.equal(trialDurationDays("enterprise"), 30);
  assert.equal(trialDurationDays("executive"), 30);
  assert.equal(trialEndsAtFrom(startedAt, "premium").toISOString(), "2026-11-21T12:00:00.000Z");
  assert.equal(
    trialEndsAtFrom(new Date("2026-01-31T12:00:00.000Z"), "premium").toISOString(),
    "2026-02-28T12:00:00.000Z",
  );
});

test("existing tenants without trial metadata retain access", () => {
  assert.equal(hasPlanAccess({ plan: "executive", providerPlanId: null, trialEndsAt: null }), true);
});

test("a new enterprise needs a Dodo subscription before the workspace opens", () => {
  const ends = new Date("2026-11-04T12:00:00.000Z");
  const early = new Date(ends.getTime() - 86_400_000);
  const fresh = { plan: "starter", providerPlanId: null, providerSubscriptionId: null, trialEndsAt: ends };
  assert.equal(hasPlanAccess(fresh, early), false, "inside the trial window but checkout not finished");
  assert.equal(accessBlockReason(fresh, early), "SUBSCRIPTION_REQUIRED");
  // Dodo confirmed the subscription (trialing): $0 today, workspace open.
  assert.equal(hasPlanAccess({ ...fresh, providerPlanId: "starter", providerSubscriptionId: "sub_1" }, early), true);
});

test("a subscriber changing plan keeps access up to but not at the trial's end", () => {
  const ends = new Date("2026-11-04T12:00:00.000Z");
  const tenant = { plan: "premium", providerPlanId: "starter", providerSubscriptionId: "sub_1", trialEndsAt: ends };
  assert.equal(hasPlanAccess(tenant, new Date(ends.getTime() - 1)), true);
  assert.equal(hasPlanAccess(tenant, ends), false);
  assert.equal(accessBlockReason(tenant, ends), "TRIAL_EXPIRED");
});

test("confirmed plans remain accessible after trial expiry", () => {
  const tenant = { plan: "premium", providerPlanId: "premium", trialEndsAt: "2026-11-04T12:00:00.000Z" };
  assert.equal(hasPlanAccess(tenant, new Date("2026-11-05T12:00:00.000Z")), true);
});

test("an unconfirmed plan is restricted after trial expiry", () => {
  const tenant = { plan: "premium", providerPlanId: null, trialEndsAt: "2026-11-04T12:00:00.000Z" };
  assert.equal(hasPlanAccess(tenant, new Date("2026-11-05T12:00:00.000Z")), false);
});

test("provider trials must match the selected plan's free trial", () => {
  assert.equal(trialPeriodDays({ interval: "day", frequency: 14 }), 14);
  assert.equal(trialPeriodDays({ interval: "week", frequency: 2 }), 14);
  assert.equal(hasProviderTrialPeriod({ interval: "day", frequency: 14 }, "starter"), true);
  assert.equal(hasProviderTrialPeriod({ interval: "day", frequency: 14 }, "standard"), true);
  assert.equal(hasProviderTrialPeriod({ interval: "day", frequency: 14 }, "premium"), false);
  assert.equal(trialPeriodDays({ interval: "day", frequency: 13 }), 13);
  assert.equal(trialPeriodDays({ interval: "month", frequency: 2 }), 60);
  assert.equal(hasProviderTrialPeriod({ interval: "month", frequency: 1 }, "premium"), true);
  assert.equal(hasProviderTrialPeriod({ interval: "month", frequency: 1 }, "executive"), true);
  assert.equal(hasProviderTrialPeriod({ interval: "day", frequency: 30 }, "premium"), false);
  assert.equal(trialPeriodDays(null), null);
});
