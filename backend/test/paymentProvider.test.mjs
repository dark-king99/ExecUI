import test from "node:test";
import assert from "node:assert/strict";
import { providerId, billingEnabled, PROVIDERS } from "../src/modules/billing/providers/index.js";
import { resolvePlanPrice, getPublicPlans } from "../src/modules/billing/pricing.service.js";

function withEnv(env, fn) {
  const keys = ["PAYMENT_PROVIDER", "DODO_PAYMENTS_API_KEY"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { return fn(); } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test("only Dodo and free early access exist", () => {
  assert.deepEqual(Object.keys(PROVIDERS).sort(), ["dodo", "free"]);
});

test("nothing configured is free early access", () => {
  withEnv({ PAYMENT_PROVIDER: undefined, DODO_PAYMENTS_API_KEY: undefined }, () => {
    assert.equal(providerId(), "free");
    assert.equal(billingEnabled(), false);
  });
});

test("explicit Dodo or a Dodo key activates Dodo", () => {
  withEnv({ PAYMENT_PROVIDER: "dodo", DODO_PAYMENTS_API_KEY: "dodo_test_x" }, () => {
    assert.equal(providerId(), "dodo");
    assert.equal(billingEnabled(), true);
  });
});

test("the six official plans use integer USD minor units", () => {
  const plans = getPublicPlans();
  assert.deepEqual(plans.map((p) => [p.id, p.prices.month.amount, p.prices.year.amount]), [
    ["starter", 12900, 159900],
    ["standard", 44900, 539900],
    ["premium", 109900, 1319900],
    ["enterprise", 219900, 2639900],
    ["executive_office", 559900, 6719900],
    ["executive_big_office", 609900, 7319900],
  ]);
});

test("invalid plan or interval is rejected server-side", () => {
  assert.throws(() => resolvePlanPrice("custom", "month"), /Unknown subscription plan/);
  assert.throws(() => resolvePlanPrice("starter", "week"), /month or year/);
});
