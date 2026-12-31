import { ValidationError } from "../../lib/errors.js";

export const EXECUI_PLANS = [
  {
    id: "starter",
    name: "Starter",
    description: "Core CRM and marketing essentials for a small team.",
    monthlyAmount: 12900,
    yearlyAmount: 159900,
    currency: "USD",
    active: true,
    displayOrder: 1,
    employeeLimit: 10,
    features: ["CRM essentials", "Marketing essentials", "100 AI assists per month"],
  },
  {
    id: "standard",
    name: "Standard",
    description: "Core CRM and marketing for growing teams.",
    monthlyAmount: 44900,
    yearlyAmount: 539900,
    currency: "USD",
    active: true,
    displayOrder: 2,
    employeeLimit: 50,
    features: ["Core CRM", "Core Marketing", "300 AI assists per month"],
  },
  {
    id: "premium",
    name: "Premium",
    description: "Full CRM and Marketing with core Services.",
    monthlyAmount: 109900,
    yearlyAmount: 1319900,
    currency: "USD",
    active: true,
    displayOrder: 3,
    employeeLimit: 250,
    features: ["Full CRM", "Full Marketing", "Core Services", "1,500 AI assists per month"],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    description: "The complete ExecUI platform with full Services.",
    monthlyAmount: 219900,
    yearlyAmount: 2639900,
    currency: "USD",
    active: true,
    displayOrder: 4,
    employeeLimit: 1000,
    features: ["Full CRM", "Full Marketing", "Full Services", "SSO", "White-labeling", "6,000 AI assists per month"],
  },
  {
    id: "executive_office",
    name: "Executive Small Office",
    description: "The complete platform for a small-office network.",
    monthlyAmount: 559900,
    yearlyAmount: 6719900,
    currency: "USD",
    active: true,
    displayOrder: 5,
    employeeLimit: 5000,
    features: ["Everything in Enterprise", "Small-office Network Operations", "30,000 AI assists per month"],
  },
  {
    id: "executive_big_office",
    name: "Executive Big Office",
    description: "The complete platform for a large enterprise network.",
    monthlyAmount: 609900,
    yearlyAmount: 7319900,
    currency: "USD",
    active: true,
    displayOrder: 6,
    employeeLimit: null,
    features: ["Everything in Enterprise", "Full Network Operations", "30,000 AI assists per month"],
  },
];

const DODO_PRODUCT_KEYS = {
  starter: { month: "DODO_PRODUCT_STARTER_MONTH", year: "DODO_PRODUCT_STARTER_YEAR" },
  standard: { month: "DODO_PRODUCT_STANDARD_MONTH", year: "DODO_PRODUCT_STANDARD_YEAR" },
  premium: { month: "DODO_PRODUCT_PREMIUM_MONTH", year: "DODO_PRODUCT_PREMIUM_YEAR" },
  enterprise: { month: "DODO_PRODUCT_ENTERPRISE_MONTH", year: "DODO_PRODUCT_ENTERPRISE_YEAR" },
  executive_office: { month: "DODO_PRODUCT_EXECUTIVE_SMALL_OFFICE_MONTH", year: "DODO_PRODUCT_EXECUTIVE_SMALL_OFFICE_YEAR" },
  executive_big_office: { month: "DODO_PRODUCT_EXECUTIVE_BIG_OFFICE_MONTH", year: "DODO_PRODUCT_EXECUTIVE_BIG_OFFICE_YEAR" },
};

export function getPublicPlans() {
  return EXECUI_PLANS.map(({ monthlyAmount, yearlyAmount, ...plan }) => ({
    ...plan,
    prices: {
      month: { amount: monthlyAmount, currency: "USD", formatted: formatUsd(monthlyAmount) },
      year: { amount: yearlyAmount, currency: "USD", formatted: formatUsd(yearlyAmount) },
    },
  }));
}

export function getPlan(planId) {
  return EXECUI_PLANS.find((plan) => plan.id === planId && plan.active) ?? null;
}

export function resolvePlanPrice(planId, billingInterval) {
  const plan = getPlan(planId);
  if (!plan) throw new ValidationError("Unknown subscription plan");
  if (!["month", "year"].includes(billingInterval)) {
    throw new ValidationError("billingInterval must be month or year");
  }
  const amount = billingInterval === "month" ? plan.monthlyAmount : plan.yearlyAmount;
  return { plan, billingInterval, amount, currency: "USD" };
}

export function getDodoProductId(planId, billingInterval) {
  const mapping = DODO_PRODUCT_KEYS[planId]?.[billingInterval];
  if (!mapping) throw new ValidationError("Unknown plan or billing interval");
  const productId = process.env[mapping]?.trim();
  if (!productId) throw Object.assign(new Error(`Missing Dodo product mapping: ${mapping}`), { status: 503 });
  if (!/^pdt_[A-Za-z0-9]+/.test(productId)) {
    throw Object.assign(new Error(`Invalid Dodo product ID in ${mapping}`), { status: 503 });
  }
  return productId;
}

export function formatUsd(amountMinor) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(amountMinor / 100);
}
