# ExecUI Pricing and Dodo Payments

## Authoritative paid plans

The backend is the source of truth. Prices are stored as integer USD minor units.

| Plan | Monthly | Yearly |
|---|---:|---:|
| Starter | $129.00 / 12900 | $1,599.00 / 159900 |
| Standard | $449.00 / 44900 | $5,399.00 / 539900 |
| Premium | $1,099.00 / 109900 | $13,199.00 / 1319900 |
| Enterprise | $2,199.00 / 219900 | $26,399.00 / 2639900 |
| Executive Small Office | $5,599.00 / 559900 | $67,199.00 / 6719900 |
| Executive Big Office | $6,099.00 / 609900 | $73,199.00 / 7319900 |

The frontend receives plan names, descriptions, features, limits and display prices from
`GET /api/account/billing/plans`. The browser never supplies an amount. Checkout requests
are resolved again by `pricing.service.js` and the Dodo product ID is required for the
selected plan and billing interval.

## Backend environment

```dotenv
PAYMENT_PROVIDER=dodo
DODO_PAYMENTS_ENVIRONMENT=test_mode
DODO_PAYMENTS_API_KEY=
DODO_PAYMENTS_WEBHOOK_KEY=
DODO_PAYMENTS_SUCCESS_URL=http://localhost:5173/welcome
DODO_PAYMENTS_CANCEL_URL=http://localhost:5173/account/billing?checkout=cancelled

DODO_PRODUCT_STARTER_MONTH=pdt_...
DODO_PRODUCT_STARTER_YEAR=pdt_...
DODO_PRODUCT_STANDARD_MONTH=pdt_...
DODO_PRODUCT_STANDARD_YEAR=pdt_...
DODO_PRODUCT_PREMIUM_MONTH=pdt_...
DODO_PRODUCT_PREMIUM_YEAR=pdt_...
DODO_PRODUCT_ENTERPRISE_MONTH=pdt_...
DODO_PRODUCT_ENTERPRISE_YEAR=pdt_...
DODO_PRODUCT_EXECUTIVE_SMALL_OFFICE_MONTH=pdt_...
DODO_PRODUCT_EXECUTIVE_SMALL_OFFICE_YEAR=pdt_...
DODO_PRODUCT_EXECUTIVE_BIG_OFFICE_MONTH=pdt_...
DODO_PRODUCT_EXECUTIVE_BIG_OFFICE_YEAR=pdt_...
```

Use `test_mode` and test products for development/staging. Use `live_mode` and live
products only after verification and Dodo test-mode testing are complete. Replace API
credentials in deployment secrets rather than committing them.

## Checkout

ExecUI owns `/checkout`, the customer information form, order summary, processing state,
and return experience. The backend creates a Dodo Checkout Session with a product from
the authoritative server-side price catalog.

The browser receives only the Dodo checkout URL and session ID. Subscription activation
depends on verified Dodo webhooks, never on the success redirect.

## Webhooks

Register `POST /api/account/billing/webhook` in Dodo and subscribe to the required
payment and subscription event resources. The route uses the raw JSON request body and
calls Dodo's `webhooks.unwrap()` signature verifier with
`DODO_PAYMENTS_WEBHOOK_KEY`.

Webhook IDs are persisted for duplicate suppression. Event processing must be repeated
through reconciliation if processing fails.

## Legacy Paddle records

Paddle integrations and SDKs are not active. Existing financial history is preserved;
provider-neutral fields replace provider-specific active billing references. Existing
Paddle subscriptions are not automatically transferred to Dodo and require customer
reauthorization and controlled migration.
