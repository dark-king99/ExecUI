/** The daily totals count subscribed companies by plan, as bare numbers. */
import test from "node:test";
import assert from "node:assert/strict";

test("daily totals: subscribed companies", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { platformTotals } = await import("../src/modules/platform/platform.scheduler.js");
  const { PLANS, CUSTOM } = await import("../src/modules/billing/plans.config.js");
  const slug = `totals-${Date.now()}`;
  t.after(() => prisma.tenant.deleteMany({ where: { slug: { startsWith: slug } } }));

  // The custom plan is not subscribed to by other tests, which share this database.
  const before = await platformTotals();
  const add = (n, data) => prisma.tenant.create({ data: { name: n, slug: `${slug}-${n}`, plan: "custom", ...data } });
  const paying = await add("paying", { providerSubscriptionId: `sub_${slug}` });
  await add("free", {});
  const after = await platformTotals();
  assert.equal(after.subscribed_custom, before.subscribed_custom + 1, "only the company with a subscription counts");

  const plans = [...PLANS, CUSTOM].map((p) => after[`subscribed_${p.id}`]);
  assert.ok(plans.every(Number.isInteger), "every plan is present, zeros included");
  assert.equal(plans.reduce((a, b) => a + b, 0), after.companies_subscribed, "the plans add up to the total");
  assert.ok(Object.values(after).every((v) => typeof v === "number"), "numbers only: no names or ids");

  // What the cancellation webhook does.
  await prisma.tenant.update({ where: { id: paying.id }, data: { plan: "standard", providerSubscriptionId: null } });
  assert.equal((await platformTotals()).subscribed_custom, before.subscribed_custom, "a cancelled company stops counting");
});
