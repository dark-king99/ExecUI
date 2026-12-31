# ExecUI Dodo Payments Migration

## Audit inventory

| Component | Original implementation | Migration action |
|---|---|---|
| Frontend checkout | Paddle transaction/SDK overlay | Rebuilt as ExecUI `/checkout` customer and order-summary form |
| Frontend pricing | Paddle `PricePreview` and provider price IDs | Replaced by backend-authoritative USD plan catalog |
| Backend provider | Paddle Node SDK adapter | Replaced by Dodo SDK adapter |
| Checkout | Hosted Paddle default payment link | Dodo Checkout Session created by the backend |
| Subscriptions | Paddle subscription update/create logic | Dodo subscription change/cancel/pause APIs |
| Webhooks | Paddle raw-signature and Paddle event names | Dodo Standard Webhooks signature verification and Dodo event mapping |
| Customer portal | Paddle hosted portal links | Dodo customer portal session |
| Invoice/refund UI | Paddle transaction and refund references | Provider-neutral Dodo payment/invoice/refund handling |
| Database | Generic tenant provider IDs plus refund text | Added provider-neutral billing customer, subscription, payment, invoice and audit models |
| Environment | Paddle API/client/webhook/price variables | Dodo test/live API, webhook, success/cancel and product variables |
| Dependencies | `@paddle/paddle-js`, `@paddle/paddle-node-sdk` | Removed; `dodopayments` added |
| Documentation and skills | Paddle pricing, checkout and webhook instructions | Replaced pricing/deployment docs and removed Paddle skill artifacts |

## Central pricing

The six authoritative plans are centralized in `backend/src/modules/billing/pricing.service.js`.
All prices are integer USD minor units. The frontend receives display prices from the backend,
but the backend independently resolves the selected plan and interval and rejects unknown
plans, intervals, and missing Dodo product mappings.

## Billing architecture

The active provider abstraction is in `backend/src/modules/billing/providers/index.js`.
Dodo implementation is under `backend/src/modules/billing/providers/dodo.provider.js`.
The provider-independent database entities are in Prisma:

- `BillingCustomer`
- `BillingSubscription`
- `BillingPayment`
- `BillingInvoice`
- `BillingAuditLog`
- provider-neutral refund reference

The migration copies legacy refund references to `providerRefundReference` and removes the
Paddle-specific refund column. Existing tenant and provider IDs are preserved as legacy
references and must not be assumed to identify Dodo objects.

## Existing subscribers

Existing Paddle subscriptions cannot be transferred automatically. Before live cutover:

1. Export all active legacy subscriptions and organizations.
2. Notify subscribers and explain that reauthorization/payment setup is required.
3. Create new Dodo subscriptions after customer checkout.
4. Keep legacy subscriptions active until the new Dodo subscription is verified.
5. Record migration status and old/new provider references in the audit log.
6. Cancel each legacy subscription only after Dodo activation and a grace period.
7. Never activate Dodo access solely from a redirect; webhooks and reconciliation are authoritative.

## Webhooks

The webhook route receives the raw JSON body and verifies Dodo's Standard Webhooks signature
using `DODO_PAYMENTS_WEBHOOK_KEY`. Duplicate `webhook-id` values are ignored using
`WebhookEvent`.

Implemented event families:

- `payment.succeeded`, `payment.failed`, `payment.processing`, `payment.cancelled`, `payment.refunded`
- `subscription.active`, `subscription.updated`, `subscription.cancelled`, `subscription.on_hold`,
  `subscription.renewed`, `subscription.failed`, `subscription.past_due`, `subscription.paused`

Exact event catalog names should be confirmed in the Dodo dashboard before enabling live delivery.

## Remaining launch blockers

- Create Dodo test/live account products for all 12 plan/interval combinations.
- Set all `DODO_PRODUCT_*` environment variables.
- Set `DODO_PAYMENTS_API_KEY` and `DODO_PAYMENTS_WEBHOOK_KEY`.
- Set `DODO_PAYMENTS_ENVIRONMENT=test_mode` or `live_mode`.
- Register and test `POST /api/account/billing/webhook`.
- Complete Dodo test-mode payments, renewals, failed payments and cancellations.
- Run database migrations against a disposable test database first.
- Complete production domain, tax, refund and merchant verification with Dodo.
- Add a reconciliation job and provider event replay UI for repeated failed webhooks.
- Confirm exact Dodo SDK response field names in live/test API responses.
