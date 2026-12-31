import { capture } from "../../lib/analytics.js";
import prisma from "../../config/database.js";
import { ValidationError, NotFoundError } from "../../lib/errors.js";
import { notifyMany } from "../notifications/notifications.service.js";
import { log } from "../../lib/logger.js";
import {
  PLANS as PLAN_TIERS, CUSTOM, DEFAULT_PLAN,
  CRM_SOLUTIONS, MKT_SOLUTIONS, SERVICES_SOLUTIONS,
  entitlementsFor, priceFor, listPriceFor, quoteFor, planLabel, aiLimitFor,
} from "../billing/plans.config.js";
import { SEGMENTS, BANDS, marketFor, displayPrice, currencyForCountry } from "../billing/pricing.book.js";
import { provider, providerId, providerInfo, billingEnabled as providerEnabled } from "../billing/providers/index.js";
import { INDUSTRIES } from "../crm/industries/registry.js";
import { getUsage as getAiUsage } from "../../lib/aiQuota.js";
import { trialDurationDays, accessBlockReason } from "../billing/trial.config.js";
import { getPublicPlans, resolvePlanPrice, getPlan } from "../billing/pricing.service.js";

// PAID mode when the active payment provider is configured; FREE early-access
// mode when it isn't — choosing a plan then activates immediately. Which
// provider is active is a configuration choice (PAYMENT_PROVIDER), because
// payment-provider availability varies by market.
const BILLING_ENABLED = () => providerEnabled();
const APP_URL = process.env.FRONTEND_URL?.replace(/\/$/, "") || "http://localhost:5173";

// ── Plan catalogue + entitlements (new model) ────────────────────────────────
const planSummary = (p) => ({
  id: p.id, name: p.name, price: p.price, tagline: p.tagline, highlighted: !!p.highlighted,
  trialDurationDays: trialDurationDays(p.id),
  crm: p.crm, marketing: p.marketing, services: p.services, network: p.network,
  industry: !!p.industry, networkDatacenterPrice: p.networkDatacenterPrice ?? null,
  ai: aiLimitFor(p.id),
  entitlements: entitlementsFor(p.id),
});

// Industries a Custom plan can bolt on (mirrors the industry registry).
const INDUSTRY_OPTIONS = Object.entries(INDUSTRIES).map(([id, def]) => ({ id, name: def.name }));

/**
 * What the Billing page renders: the tiers, the custom config, the selectable
 * solution catalog and industry options — priced for THIS tenant's market.
 *
 * Prices come from here rather than from the frontend's plan mirror because the
 * regional price book is server-side only. A browser-side copy would be a second
 * source of truth for money, and the easier one to tamper with.
 */
export const getPlanCatalog = async (tenantId, countryCode) => {
  const tenant = tenantId
    ? await prisma.tenant.findUnique({ where: { id: tenantId }, select: { country: true, segment: true, networkProfile: true, industry: true } })
    : null;
  const opts = { country: tenant?.country ?? null, segment: tenant?.segment ?? null };

  return {
    plans: getPublicPlans(),
    custom: CUSTOM,
    market: marketFor(opts),
    segments: SEGMENTS.map(({ id, label, describe }) => ({ id, label, describe })),
    bands: BANDS.map(({ id, label }) => ({ id, label })),
    provider: providerInfo(),
    ...(countryCode ? { countryCode } : {}),
    catalog: {
      crm: CRM_SOLUTIONS, marketing: MKT_SOLUTIONS, services: SERVICES_SOLUTIONS,
      industries: INDUSTRY_OPTIONS,
    },
  };
};

// Current subscription state for a tenant, enriched by the active provider.
export const getBilling = async (tenantId) => {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw new NotFoundError("Tenant not found");
  const planId = tenant.plan || DEFAULT_PLAN;
  const customSolutions = tenant.planSolutions || [];

  const priceOpts = {
    networkProfile: tenant.networkProfile, industry: tenant.industry,
    country: tenant.country, segment: tenant.segment,
  };
  const price = priceFor(planId, customSolutions, priceOpts);
  const base = {
    plan: planId,
    planName: planLabel(planId),
    price,
    // What the list price is, what this market pays, and in what currency the
    // figure is being shown — so no surface has to guess.
    listPrice: listPriceFor(planId, customSolutions, priceOpts),
    display: displayPrice(price, { country: tenant.country }),
    market: marketFor({ country: tenant.country, segment: tenant.segment }),
    provider: providerInfo(),
    interval: "month",
    customSolutions,
    industry: tenant.industry || "general",
    networkProfile: tenant.networkProfile || "office",
    entitlements: entitlementsFor(planId, customSolutions),
    ai: await getAiUsage(tenantId),
    // subscription_required: a new enterprise that hasn't finished payment
    // checkout yet — the workspace stays closed until it does.
    status: !BILLING_ENABLED() || tenant.providerPlanId === planId
      ? "active"
      : tenant.trialEndsAt
        ? accessBlockReason(tenant) === "SUBSCRIPTION_REQUIRED"
          ? "subscription_required"
          : new Date(tenant.trialEndsAt) > new Date() ? "trialing" : "expired"
        : "none",
    planConfirmed: !BILLING_ENABLED() || tenant.providerPlanId === planId,
    trialEndsAt: tenant.trialEndsAt,
    trialDurationDays: tenant.trialEndsAt ? trialDurationDays(planId) : null,
    freeEarlyAccess: !BILLING_ENABLED(),
    billingEnabled: BILLING_ENABLED(),
    ...(providerId() === "dodo" ? { dodoCustomerId: tenant.providerCustomerId ?? null } : {}),
    subscription: null,
    nextRenewal: null,
  };

  const active = provider();
  try {
    let subscription = tenant.providerSubscriptionId && active.getSubscription
      ? await active.getSubscription(tenantId, {
        customerId: tenant.providerCustomerId,
        subscriptionId: tenant.providerSubscriptionId,
      })
      : null;
    if (!subscription && active.findActiveSubscription && tenant.providerCustomerId) {
      subscription = await active.findActiveSubscription(tenantId, { customerId: tenant.providerCustomerId });
      if (subscription) {
        await prisma.tenant.update({
          where: { id: tenantId },
          data: { providerSubscriptionId: subscription.id },
        });
      }
    }
    if (!subscription) return base;
    return {
      ...base,
      status: subscription.status,
      subscription,
      interval: subscription.billingInterval ?? "month",
      nextRenewal: subscription.currentPeriodEnd ?? null,
    };
  } catch (err) {
    log.error("billing_subscription_load_failed", { provider: active.id, error: err.message });
    throw err;
  }
};

// Validate a plan request and resolve the (namespaced) custom solution list.
function resolvePlan(plan, customSolutions = []) {
  const valid = [...PLAN_TIERS.map((p) => p.id), "custom"];
  if (!valid.includes(plan)) throw new ValidationError("Unknown plan");
  if (plan !== "custom") return { plan, solutions: [] };

  // Custom is CRM + Marketing only; minimum 8 solutions.
  const crmIds = CRM_SOLUTIONS.map((s) => `crm:${s.id}`);
  const mktIds = MKT_SOLUTIONS.map((s) => `marketing:${s.id}`);
  const solutions = [...new Set(customSolutions)].filter((s) => crmIds.includes(s) || mktIds.includes(s));
  if (solutions.length < CUSTOM.minUnits) {
    throw new ValidationError(`A custom plan needs at least ${CUSTOM.minUnits} solutions.`);
  }
  return { plan, solutions };
}

// Every plan change lands in the audit log. Webhook-driven changes have no
// acting user, so they're attributed to a tenant admin with a provider note.
async function auditPlanChange(tenantId, actorId, detail) {
  try {
    let userId = actorId;
    if (!userId) {
      const admin = await prisma.user.findFirst({
        where: { tenantId, role: { name: "enterprise_admin" } }, select: { id: true },
      });
      userId = admin?.id;
    }
    if (!userId) return;
    await prisma.auditLog.create({
      data: { userId, tenantId, action: "billing_plan_change", resource: "billing", detail },
    });
  } catch { /* the audit trail must never break billing */ }
}

// Notify every tenant admin's bell (billing events concern admins only).
async function notifyAdmins(tenantId, payload) {
  try {
    const admins = await prisma.user.findMany({
      where: { tenantId, role: { name: { in: ["enterprise_admin", "system_admin"] } } },
      select: { id: true },
    });
    await notifyMany(admins.map((a) => a.id), { tenantId, type: "system", link: "/account/billing", ...payload });
  } catch { /* ignore */ }
}

// Apply a plan to a tenant immediately (used in free mode and after payment).
async function activatePlan(tenantId, plan, solutions, extra = {}, actorId = null) {
  const before = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { plan: true } });
  const tenant = await prisma.tenant.update({
    where: { id: tenantId },
    data: { plan, planSolutions: solutions, providerPlanId: plan, ...extra },
  });
  auditPlanChange(tenantId, actorId, `Plan ${before?.plan ?? "?"} → ${plan}${actorId ? "" : ` (${providerId()})`}`);
  capture("plan_activated", { from: before?.plan ?? null, to: plan });
  return {
    activated: true,
    plan: tenant.plan,
    planName: planLabel(tenant.plan),
    price: priceFor(tenant.plan, tenant.planSolutions, { networkProfile: tenant.networkProfile, industry: tenant.industry }),
    customSolutions: tenant.planSolutions,
    industry: tenant.industry || "general",
    entitlements: entitlementsFor(tenant.plan, tenant.planSolutions),
  };
}

// Build a recurring line item from the plan config using inline price data.
function buildLineItems(plan, solutions, opts = {}) {
  // The charged amount is the price-book amount, not the published list price —
  // otherwise a Liberian SME would see a local price on the plan card and a very
  // different number at checkout.
  const amount = priceFor(plan, solutions, opts);
  const tier = PLAN_TIERS.find((p) => p.id === plan);
  const name = plan === "custom" ? "ExecUI Custom Plan" : `ExecUI ${tier?.name ?? plan}`;
  const description = plan === "custom"
    ? `${solutions.length} solutions`
    : (tier?.tagline ?? "");
  return [{
    quantity: 1,
    price_data: {
      // USD is what we settle in. Local currency on the plan card is indicative
      // and labelled as such — see pricing.book.js.
      currency: "usd",
      unit_amount: Math.round(amount * 100),
      recurring: { interval: "month" },
      product_data: { name, description: description || undefined },
    },
  }];
}

/**
 * Choose a plan.
 *  - FREE mode activates immediately.
 *  - PAID mode returns checkout or offline-invoice details; the plan is applied
 *    only after the provider confirms payment.
 */
export const selectPlan = async (tenantId, {
  plan, customSolutions = [], industry, networkProfile, billingInterval = "month",
  customerInfo = {}, billingAddress = {},
}, actorId = null) => {
  const { solutions } = resolvePlan(plan, customSolutions);
  // A chosen industry (e.g. the Custom plan's add-on) is applied to the tenant.
  const extra = industry != null ? { industry: String(industry) } : {};

  // The network profile is a property of the plan: only Executive has network,
  // and its tier (office vs enterprise/datacenter) is chosen here — not from the
  // Network module. Any non-network plan is normalised back to "office".
  const planDef = PLAN_TIERS.find((p) => p.id === plan);
  if (planDef?.network) extra.networkProfile = networkProfile === "datacenter" ? "datacenter" : "office";
  else extra.networkProfile = "office";

  if (!BILLING_ENABLED()) {
    return { ...(await activatePlan(tenantId, plan, solutions, extra, actorId)), freeEarlyAccess: true };
  }

  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw new NotFoundError("Tenant not found");
  // Apply the industry + network-tier choices immediately (access layer); billing follows on the webhook.
  const trialIsActive = tenant.trialEndsAt && new Date(tenant.trialEndsAt) > new Date();
  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      ...(trialIsActive ? { plan, planSolutions: solutions } : {}),
      ...(industry != null ? { industry: String(industry) } : {}),
      networkProfile: extra.networkProfile,
    },
  });

  const priceOpts = {
    networkProfile: extra.networkProfile, industry,
    country: tenant.country, segment: tenant.segment,
  };
  const amountUsd = priceFor(plan, solutions, priceOpts);
  const currency = currencyForCountry(tenant.country);
  const shown = displayPrice(amountUsd, { country: tenant.country });

  const active = provider();
  const metadata = {
    tenantId, plan, planSolutions: JSON.stringify(solutions), industry: industry ?? "",
    networkProfile: extra.networkProfile, billingInterval,
  };

  const customerUser = actorId
    ? await prisma.user.findUnique({ where: { id: actorId }, select: { email: true, firstName: true, lastName: true } })
    : null;
  const admin = customerUser ?? await prisma.user.findFirst({
    where: { tenantId, role: { name: "enterprise_admin" } },
    select: { email: true, firstName: true, lastName: true },
  });

  let dodoPlan = plan;
  if (dodoPlan === "executive") {
    dodoPlan = extra.networkProfile === "datacenter" ? "executive_big_office" : "executive_office";
  }
  if (plan === "custom") {
    throw new ValidationError("Custom plans are not available through Dodo checkout.");
  }
  const authorizedPrice = resolvePlanPrice(dodoPlan, billingInterval);
  if (tenant.providerSubscriptionId && active.id === "dodo" && active.updateSubscription) {
    const updated = await active.updateSubscription({
      subscriptionId: tenant.providerSubscriptionId,
      plan: dodoPlan,
      billingInterval,
      effectiveAt: "next_billing_date",
    });
    if (updated.paymentLink) {
      return {
        requiresPayment: true,
        provider: "dodo",
        checkoutUrl: updated.paymentLink,
        successUrl: `${APP_URL}/account/billing?checkout=success`,
        cancelUrl: `${APP_URL}/account/billing?checkout=cancelled`,
        sessionId: null,
        amountUsd: authorizedPrice.amount / 100,
        display: { local: authorizedPrice.amount / 100, currency: "USD" },
        plan,
        planName: planLabel(plan),
      };
    }
    return {
      requiresPayment: false,
      scheduledPlanChange: true,
      provider: "dodo",
      plan,
      planName: planLabel(plan),
      billingInterval,
    };
  }

  const result = await active.createCheckout({
    tenantId, plan: dodoPlan, planSolutions: solutions,
    amountMinor: authorizedPrice.amount,
    amountUsd: authorizedPrice.amount / 100,
    localAmount: shown.local,
    currency,
    customerId: tenant.providerCustomerId,
    customerEmail: customerInfo.email || admin?.email || null,
    customerName: customerInfo.name || [admin?.firstName, admin?.lastName].filter(Boolean).join(" ") || null,
    customerPhone: customerInfo.phone || null,
    billingAddress,
    billingInterval,
    networkProfile: extra.networkProfile,
    metadata,
  });

  // A provider that can't take money right now (nothing configured) activates
  // the plan rather than stranding the customer on a dead checkout.
  if (result.activateNow) {
    return { ...(await activatePlan(tenantId, plan, solutions, extra, actorId)), freeEarlyAccess: true, reason: result.reason };
  }

  return {
    requiresPayment: true,
    provider: active.id,
    checkoutUrl: result.url ?? null,
    successUrl: result.successUrl ?? null,
    cancelUrl: result.cancelUrl ?? null,
    sessionId: result.sessionId ?? null,
    amountUsd,
    display: shown,
    plan,
    planName: planLabel(plan),
  };
};

// ── Public service functions ──────────────────────────────────────────────────

export const getInvoices = async (tenantId) => {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw new NotFoundError("Tenant not found");
  const active = provider();
  return active.listInvoices(tenantId, { customerId: tenant.providerCustomerId });
};

export const createPortalSession = async (tenantId) => {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw new NotFoundError("Tenant not found");
  const active = provider();
  if (!active.capabilities?.customerPortal) return { supported: false, url: null };
  return active.createPortalSession(tenantId, {
    customerId: tenant.providerCustomerId,
    subscriptionIds: tenant.providerSubscriptionId ? [tenant.providerSubscriptionId] : [],
  });
};

export const cancelSubscription = async (tenantId, { cancelAtNextBillingDate = true, reason, comment } = {}) => {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant?.providerSubscriptionId) throw new ValidationError("No active Dodo subscription exists");
  const active = provider();
  if (!active.cancelSubscription) throw new NotFoundError("Subscription cancellation is not supported");
  const result = await active.cancelSubscription({
    subscriptionId: tenant.providerSubscriptionId,
    cancelAtNextBillingDate,
    reason,
    comment,
  });
  await auditPlanChange(tenantId, null, "Subscription cancellation requested");
  notifyAdmins(tenantId, {
    title: "Subscription cancellation requested",
    body: cancelAtNextBillingDate
      ? "The subscription will remain active until the end of the current billing period."
      : "The subscription has been requested for immediate cancellation.",
  });
  return { success: true, result };
};

export const setSubscriptionPaused = async (tenantId, paused) => {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant?.providerSubscriptionId) throw new ValidationError("No active Dodo subscription exists");
  const active = provider();
  if (!active.pauseSubscription) throw new NotFoundError("Subscription pause/resume is not supported");
  await active.pauseSubscription({ subscriptionId: tenant.providerSubscriptionId, paused });
  await auditPlanChange(tenantId, null, paused ? "Subscription paused" : "Subscription resumed");
  return { success: true, paused: !!paused };
};

export const getAdminRevenueMetrics = async () => {
  const [activeSubscriptions, payments, recentCancelled] = await Promise.all([
    prisma.billingSubscription.findMany({
      where: { status: "active" },
      select: { billingInterval: true, amount: true, currency: true, planId: true },
    }),
    prisma.billingPayment.findMany({
      where: { status: "succeeded" },
      select: { amount: true, currency: true, transactionDate: true },
    }),
    prisma.billingSubscription.count({
      where: { status: "cancelled" },
    }),
  ]);
  const mrrMinor = activeSubscriptions.reduce((sum, subscription) =>
    sum + (subscription.billingInterval === "year"
      ? Math.round(subscription.amount / 12)
      : subscription.amount), 0);
  const arrMinor = mrrMinor * 12;
  const collectedMinor = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const byPlan = activeSubscriptions.reduce((result, subscription) => {
    result[subscription.planId] = (result[subscription.planId] ?? 0) + 1;
    return result;
  }, {});
  return {
    currency: "USD",
    activeSubscriptions: activeSubscriptions.length,
    cancelledSubscriptions: recentCancelled,
    collectedMinor,
    mrrMinor,
    arrMinor,
    byPlan,
  };
};

export const getInvoicePdf = async (tenantId, invoiceId) => {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw new NotFoundError("Tenant not found");
  const active = provider();
  if (!active.getInvoicePdf) throw new NotFoundError("Invoice downloads are not supported by this provider");
  const url = await active.getInvoicePdf(tenantId, invoiceId, { customerId: tenant.providerCustomerId });
  if (!url) throw new NotFoundError("Invoice PDF is not available");
  return { url };
};

export const handleWebhook = async (payload, headers) => {
  const active = provider();
  if (!active.capabilities?.webhooks || !active.verifyWebhook) {
    throw Object.assign(new Error("Webhooks are not supported by the active payment provider"), { status: 400 });
  }
  const event = await active.verifyWebhook(payload, headers);
  const eventId = event.eventId ?? event.id;
  if (!eventId || !event.eventType) {
    throw Object.assign(new Error("Payment webhook did not include an event id and type"), { status: 400 });
  }

  try {
    await prisma.webhookEvent.create({ data: { id: eventId, type: event.eventType } });
  } catch (err) {
    if (err.code === "P2002") return { received: true, duplicate: true };
    throw err;
  }

  const data = event.data ?? {};
  const metadata = data.metadata ?? data.customData ?? {};
  const tenantId = metadata.tenantId ?? data.tenantId ?? null;
  const customerId = data.customer_id ?? data.customerId ?? null;
  const subscriptionId = data.subscription_id ?? data.subscriptionId ?? null;
  const paymentId = data.payment_id ?? data.paymentId ?? null;
  const dodoStatus = data.status ?? null;

  const tenant = tenantId
    ? await prisma.tenant.findUnique({ where: { id: tenantId } })
    : customerId
      ? await prisma.tenant.findFirst({ where: { providerCustomerId: customerId } })
      : null;

  if (!tenant) return { received: true, processed: false, reason: "tenant_not_found" };

  if (customerId || subscriptionId) {
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: {
        ...(customerId ? { providerCustomerId: customerId } : {}),
        ...(subscriptionId ? { providerSubscriptionId: subscriptionId } : {}),
      },
    });
  }

  if (["payment.succeeded", "subscription.active", "subscription.renewed"].includes(event.eventType)) {
    const plan = metadata.plan;
    if (!plan) return { received: true, processed: false, reason: "missing_plan_metadata" };
    const internalPlan = ["executive_office", "executive_big_office"].includes(plan) ? "executive" : plan;
    const interval = metadata.billingInterval === "year" ? "year" : "month";
    const authorized = resolvePlanPrice(plan, interval);

    if (customerId) {
      const customerUser = await prisma.user.findFirst({
        where: { tenantId: tenant.id },
        select: { id: true, email: true, firstName: true, lastName: true },
      });
      await prisma.billingCustomer.upsert({
        where: { tenantId: tenant.id },
        create: {
          tenantId: tenant.id,
          userId: customerUser?.id ?? null,
          provider: "dodo",
          providerCustomerId: customerId,
          email: customerUser?.email ?? "",
          name: [customerUser?.firstName, customerUser?.lastName].filter(Boolean).join(" ") || null,
          billingAddress: {},
        },
        update: {
          providerCustomerId: customerId,
          provider: "dodo",
          email: customerUser?.email ?? "",
          name: [customerUser?.firstName, customerUser?.lastName].filter(Boolean).join(" ") || null,
        },
      });
    }

    if (subscriptionId) {
      await prisma.billingSubscription.upsert({
        where: { providerSubscriptionId: subscriptionId },
        create: {
          organizationId: tenant.id,
          planId: internalPlan,
          provider: "dodo",
          providerSubscriptionId: subscriptionId,
          status: "active",
          billingInterval: interval,
          currency: authorized.currency,
          amount: authorized.amount,
        },
        update: {
          planId: internalPlan,
          status: "active",
          billingInterval: interval,
          currency: authorized.currency,
          amount: authorized.amount,
        },
      });
    }

    if (paymentId) {
      await prisma.billingPayment.upsert({
        where: { providerPaymentId: paymentId },
        create: {
          organizationId: tenant.id,
          subscriptionId: subscriptionId ?? null,
          provider: "dodo",
          providerPaymentId: paymentId,
          amount: authorized.amount,
          currency: authorized.currency,
          status: "succeeded",
        },
        update: {
          organizationId: tenant.id,
          subscriptionId: subscriptionId ?? null,
          status: "succeeded",
        },
      });
    }

    await activatePlan(tenant.id, internalPlan, [], {
      providerCustomerId: customerId,
      providerSubscriptionId: subscriptionId,
      ...(plan === "executive_office" ? { networkProfile: "office" } : {}),
      ...(plan === "executive_big_office" ? { networkProfile: "datacenter" } : {}),
    });
  }

  if (event.eventType === "subscription.cancelled") {
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: { providerSubscriptionId: null, providerPlanId: null },
    });
    notifyAdmins(tenant.id, {
      title: "Subscription cancelled",
      body: "The Dodo subscription cancellation was confirmed.",
    });
  }

  if (["payment.failed", "subscription.failed", "subscription.on_hold", "subscription.past_due", "subscription.paused", "subscription.updated"].includes(event.eventType)) {
    if (paymentId) {
      await prisma.billingPayment.upsert({
        where: { providerPaymentId: paymentId },
        create: {
          organizationId: tenant.id,
          subscriptionId: subscriptionId ?? null,
          provider: "dodo",
          providerPaymentId: paymentId,
          amount: 0,
          currency: "USD",
          status: dodoStatus ?? "failed",
        },
        update: {
          organizationId: tenant.id,
          subscriptionId: subscriptionId ?? null,
          status: dodoStatus ?? "failed",
        },
      });
    }
    notifyAdmins(tenant.id, {
      title: "Billing attention required",
      body: `Dodo reported ${event.eventType}${dodoStatus ? ` (${dodoStatus})` : ""}${paymentId ? ` for payment ${paymentId}` : ""}.`,
    });
  }

  return { received: true };
};
