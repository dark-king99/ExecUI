# ExecUI Domains and Billing

ExecUI supports a two-host deployment:

| Host | Responsibility |
|---|---|
| `executiveui.com` | Marketing, enterprise sign-up, ExecUI-owned checkout and legal pages |
| `app.executiveui.com` | Authenticated workspace and billing dashboard |

The hosts are optional. The application can run on one domain with `VITE_SITE_ORIGIN` and
`VITE_APP_ORIGIN` unset.

When two hosts are used:

1. Enterprise onboarding creates the organization on the workspace API.
2. The customer is sent to `/checkout` on the website or app host.
3. ExecUI creates a Dodo Checkout Session server-side.
4. Dodo serves only the secure payment step.
5. Dodo redirects back to the configured success or cancellation URL.
6. Dodo webhooks activate and synchronize the organization subscription.

Backend environment:

| Variable | Purpose |
|---|---|
| `FRONTEND_URL` | Primary frontend/workspace URL |
| `SITE_URL` | Optional public website host |
| `DODO_PAYMENTS_SUCCESS_URL` | Return URL after payment |
| `DODO_PAYMENTS_CANCEL_URL` | Return URL after checkout cancellation |
| `CORS_ORIGINS` | Approved API origins when the frontend and API use separate hosts |
