import { dodoClient, dodoEnvironment } from "./dodo/dodo.client.js";
import { getDodoProductId, resolvePlanPrice } from "../pricing.service.js";
import { ValidationError } from "../../../lib/errors.js";

function appUrl(path) {
  const base = (process.env.FRONTEND_URL || process.env.SITE_URL || "http://localhost:5173").replace(/\/$/, "");
  return `${base}${path}`;
}

function normalizeStatus(status) {
  const mapping = {
    pending: "pending",
    active: "active",
    trialing: "trialing",
    past_due: "past_due",
    on_hold: "on_hold",
    paused: "paused",
    cancelled: "cancelled",
    canceled: "cancelled",
    failed: "failed",
    expired: "expired",
  };
  return mapping[status] ?? "pending";
}

export default {
  id: "dodo",
  label: "Dodo Payments",
  capabilities: {
    hostedCheckout: true,
    savedCards: true,
    customerPortal: true,
    invoiceHistory: true,
    webhooks: true,
    recurring: true,
    subscriptionUpdates: true,
  },
  configured: () => {
    try {
      dodoEnvironment();
      return !!process.env.DODO_PAYMENTS_API_KEY?.trim();
    } catch {
      return false;
    }
  },
  methods: ["Card", "Digital wallet", "Local payment methods"],
  notes: "Dodo Payments processes subscriptions; ExecUI owns the customer billing experience.",

  async createCheckout({
    tenantId,
    plan,
    billingInterval,
    customerEmail,
    customerName,
    customerPhone,
    billingAddress,
  }) {
    const { amount, currency } = resolvePlanPrice(plan, billingInterval);
    const productId = getDodoProductId(plan, billingInterval);
    const client = dodoClient();
    const customer = customerEmail
      ? { email: customerEmail, ...(customerName ? { name: customerName } : {}), ...(customerPhone ? { phone_number: customerPhone } : {}) }
      : undefined;

    const session = await client.checkoutSessions.create({
      product_cart: [{ product_id: productId, quantity: 1 }],
      ...(customer ? { customer } : {}),
      ...(billingAddress?.country ? {
        billing_address: {
          country: billingAddress.country,
          ...(billingAddress.city ? { city: billingAddress.city } : {}),
          ...(billingAddress.state ? { state: billingAddress.state } : {}),
          ...(billingAddress.street ? { street: billingAddress.street } : {}),
          ...(billingAddress.zipcode ? { zipcode: billingAddress.zipcode } : {}),
        },
      } : {}),
      billing_currency: "USD",
      customization: {
        checkout_variant: "standard",
        theme: "system",
        show_order_details: true,
      },
      metadata: {
        tenantId,
        plan,
        billingInterval,
        amountMinor: String(amount),
        currency,
      },
      return_url: process.env.DODO_PAYMENTS_SUCCESS_URL || appUrl("/welcome"),
      cancel_url: process.env.DODO_PAYMENTS_CANCEL_URL || appUrl("/account/billing?checkout=cancelled"),
    });

    if (!session.checkout_url && !session.session_id) {
      throw Object.assign(new Error("Dodo did not return a checkout session"), { status: 502 });
    }

    return {
      activateNow: false,
      url: session.checkout_url ?? null,
      sessionId: session.session_id,
      amountMinor: amount,
      currency,
    };
  },

  async getSubscription(_tenantId, { subscriptionId }) {
    if (!subscriptionId) return null;
    const subscription = await dodoClient().subscriptions.retrieve(subscriptionId);
    return {
      id: subscription.subscription_id ?? subscription.id,
      customerId: subscription.customer_id,
      status: normalizeStatus(subscription.status),
      billingInterval: subscription.payment_frequency_interval?.toLowerCase() === "year" ? "year" : "month",
      currentPeriodStart: subscription.current_period_start ?? subscription.created_at ?? null,
      currentPeriodEnd: subscription.next_billing_date ?? subscription.current_period_end ?? null,
      nextBillingDate: subscription.next_billing_date ?? null,
      currency: subscription.currency ?? "USD",
      amount: subscription.recurring_pre_tax_amount ?? null,
      providerProductId: subscription.product_id ?? null,
    };
  },

  async updateSubscription({ subscriptionId, plan, billingInterval, effectiveAt = "next_billing_date" }) {
    if (!subscriptionId) throw new ValidationError("No Dodo subscription exists to update");
    const productId = getDodoProductId(plan, billingInterval);
    const response = await dodoClient().subscriptions.changePlan(subscriptionId, {
      product_id: productId,
      proration_billing_mode: "prorated_immediately",
      quantity: 1,
      effective_at: effectiveAt,
      on_payment_failure: "prevent_change",
    });
    return {
      id: subscriptionId,
      status: normalizeStatus(response.status),
      customerId: response.customer_id ?? null,
      paymentLink: response.payment_link ?? null,
      scheduledChange: response.scheduled_change ?? null,
    };
  },

  async cancelSubscription({ subscriptionId, cancelAtNextBillingDate = true, reason, comment }) {
    if (!subscriptionId) throw new ValidationError("No Dodo subscription exists to cancel");
    return dodoClient().subscriptions.update(subscriptionId, {
      status: "cancelled",
      cancel_at_next_billing_date: cancelAtNextBillingDate,
      cancel_reason: reason ?? "cancelled_by_customer",
      cancellation_comment: comment ?? "Cancelled by the organization administrator",
    });
  },

  async pauseSubscription({ subscriptionId, paused }) {
    if (!subscriptionId) throw new ValidationError("No Dodo subscription exists");
    return dodoClient().subscriptions.update(subscriptionId, { status: paused ? "paused" : "active" });
  },

  async verifyWebhook(payload, headers) {
    const key = process.env.DODO_PAYMENTS_WEBHOOK_KEY?.trim();
    if (!key) throw Object.assign(new Error("DODO_PAYMENTS_WEBHOOK_KEY is not configured"), { status: 503 });
    const event = dodoClient().webhooks.unwrap(Buffer.isBuffer(payload) ? payload.toString("utf8") : String(payload), {
      headers: {
        "webhook-id": headers["webhook-id"] ?? "",
        "webhook-signature": headers["webhook-signature"] ?? "",
        "webhook-timestamp": headers["webhook-timestamp"] ?? "",
      },
      key,
    });
    return {
      eventId: event.webhook_id ?? event.webhookId ?? headers["webhook-id"] ?? event.id,
      eventType: event.type,
      timestamp: event.timestamp,
      data: event.data ?? event,
    };
  },

  async listInvoices(_tenantId, { customerId }) {
    if (!customerId) return [];
    const payments = await dodoClient().payments.list({ customer_id: customerId, page_size: 100 });
    const items = payments.data ?? payments.items ?? [];
    return items.map((payment) => ({
      id: payment.payment_id ?? payment.id,
      number: payment.invoice_id ?? payment.payment_id ?? payment.id,
      amount: payment.total_amount ?? payment.amount ?? 0,
      currency: payment.currency ?? "USD",
      status: payment.status,
      paidAt: payment.created_at ?? null,
      pdfUrl: payment.invoice_url ?? null,
    }));
  },

  async getInvoicePdf(_tenantId, invoiceId) {
    const invoices = dodoClient().invoices;
    if (typeof invoices.retrieve === "function") {
      const invoice = await invoices.retrieve(invoiceId);
      return invoice.pdf_url ?? invoice.invoice_pdf_url ?? invoice.url ?? null;
    }
    return null;
  },

  async findFirstPaidSubscriptionTransaction(_tenantId, { subscriptionId }) {
    if (!subscriptionId) return null;
    const payments = await dodoClient().payments.list({
      subscription_id: subscriptionId,
      status: "succeeded",
      page_size: 100,
      sort_by: "created_at",
    });
    const items = payments.data ?? payments.items ?? [];
    const paid = items.find((payment) => payment.status === "succeeded");
    if (!paid) return null;
    return {
      transactionId: paid.payment_id ?? paid.id,
      amount: paid.total_amount ?? paid.amount ?? 0,
      currency: paid.currency ?? "USD",
      paidAt: paid.created_at ? new Date(paid.created_at) : null,
    };
  },

  async createPortalSession(_tenantId, { customerId }) {
    if (!customerId) return { supported: false, url: null };
    const session = await dodoClient().customers.customerPortal.create(customerId, {
      return_url: process.env.DODO_PAYMENTS_CANCEL_URL || appUrl("/account/billing"),
    });
    return {
      supported: true,
      url: session.link ?? session.url ?? session.portal_url ?? null,
    };
  },

  async createCustomer({ email, name, phone, address }) {
    return dodoClient().customers.create({
      email,
      ...(name ? { name } : {}),
      ...(phone ? { phone_number: phone } : {}),
      ...(address ? { address } : {}),
    });
  },
};
