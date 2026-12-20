# Product Analytics & User-Activity Tracking

ExecUI can stream real user-behavior data to an external analytics tool so you
can answer the three questions that matter for improving the product:

| Question | What answers it | Where it comes from |
|---|---|---|
| **Where did the user stop?** | Pageview **funnels** & drop-off | SPA pageviews on every route change |
| **What didn't they understand?** | Heatmaps, rage/dead clicks | Autocapture |
| **Which part (UI or backend) needs work?** | UI **error** events + backend **5xx** events | Error boundary / global handlers + server error middleware |

The default provider is **PostHog** (one tool covering all three), wired through
a thin, provider-agnostic layer. Nothing is vendor-locked: swapping tools means
editing one file on each side.

## How it degrades honestly

- **No keys set → a safe no-op.** The app is fully usable and sends nothing
  anywhere. This is the default in dev and for anyone who hasn't opted in.
- **Keys set → live.** Events stream to your PostHog project.

## Turn it on

1. Create a project at [PostHog](https://posthog.com) (cloud or self-hosted) and
   copy the **Project API Key**.
   Then switch on **Cookieless tracking** (Settings → Web analytics). Without it
   PostHog silently drops every event from the website and the workspace.
2. **Frontend** — set in `frontend/.env`:
   ```
   VITE_POSTHOG_KEY=phc_xxx
   VITE_POSTHOG_HOST=https://us.i.posthog.com   # or eu / your self-host
   ```
3. **Backend** — set in `backend/.env` (captures server 5xx errors):
   ```
   POSTHOG_KEY=phc_xxx
   POSTHOG_HOST=https://us.i.posthog.com
   ```
4. Rebuild the frontend and restart the backend. Done.

**On Railway**, set all four variables on the service: `VITE_POSTHOG_KEY`,
`VITE_POSTHOG_HOST`, `POSTHOG_KEY`, `POSTHOG_HOST`. Both keys are the same
**project** key (`phc_…`), which is public by design. The `VITE_` pair is baked in
when the image is built, so changing it needs a redeploy, not a restart. Never put
a **personal** key (`phx_…`) in any of them.

Events carry `environment` (`development` / `production`) and `app`
(`exec-ui-web` / `exec-ui-api`), so filter insights to `environment = production`.
Automated tests send nothing, and PostHog ignores automated browsers.

## Who is tracked, and how

| | Everyone | SUL TECH staff |
|---|---|---|
| Pages, clicks, speed, errors | Yes, anonymous | Yes |
| Linked to a person, role or organization | No | To the staff account |
| Session recorded | **No** | Yes, with text, inputs and images masked |
| Stored on the device | Nothing | An id in browser storage |
| Counted in the dashboards | Yes | No (`$internal_or_test_user`) |

Staff are accounts with the `system_admin` role or an email listed in
`STAFF_EMAILS` (backend, comma-separated). The server marks them at sign-in, so a
change applies the next time they sign in. Being staff gives no extra access.

PostHog counts anonymous visitors with a code it works out from the date, IP
address, browser and website. The code changes daily, so one person visiting on
three days counts as three visitors, and a funnel only joins up steps taken on
the same day.

## What gets captured

**Frontend** (`frontend/src/lib/analytics.js`)
- `$pageview` on every route change, `$pageleave`, and clicks with all text masked.
  Give an element a `data-testid` or `id` to recognise it.
- `$exception` for UI crashes and uncaught errors, with email addresses removed.
- `logged_in`, `enterprise_signup_verified`, `sso_login_started`. Add more with
  `import { track } from "lib/analytics"; track("event_name", { ...props })`.

**Backend** (`backend/src/lib/analytics.js`), always sent as `server`
- `$exception` for every **5xx**, with the route pattern (`GET /api/crm/deals/:id`),
  status and `requestId`. Look the request number up in the server logs when you
  need to know more.
- `$exception` for background jobs, at most one per job every ten minutes.
- `platform_totals`, daily: `active_people_7d`, `active_companies_7d`,
  `people_total`, `companies_total`, `companies_subscribed` and one per plan
  (`subscribed_starter`, `subscribed_standard`, …). Subscribed means an open
  subscription, free trial included. Counted from our own database and sent as
  bare numbers. It can be sent more than once a day, so chart the **maximum**.
- Product events: `enterprise_created`, `plan_activated`, `member_invited`,
  `execai_run_finished`, `execai_action_finished` (action, outcome, risk), plus the
  CRM, document, workflow, approval and integration events.
- `$ai_generation` for each AI call: model, tokens, latency, status. No prompts.
- Add more with `capture(event, props)`.

Never put a name, an id or anything a customer typed in an event.

## Dashboards and alerts

Set up in the PostHog project, not in this repository. All are limited to
`environment = production`.

| Dashboard | Shows |
|---|---|
| [Sign-up and growth](https://us.posthog.com/project/651119/dashboard/2515805) | Sign-up funnel, share of companies subscribed, subscribed companies by plan, visitors and where they come from |
| [Errors and speed](https://us.posthog.com/project/651119/dashboard/2515806) | Errors per hour, top errors, failing routes and jobs, page speed |
| [Product usage and ExecAI](https://us.posthog.com/project/651119/dashboard/2515807) | Active people and companies (from `platform_totals`), most opened pages, ExecAI outcomes, failed AI calls |

Two alerts are checked hourly and go to the project owner by email:

- **New error on the live site:** an error not seen in the previous 90 days.
- **More than 20 errors in an hour.**

Renaming an event or property in the code breaks the chart that uses it. The
sign-up funnel also depends on the `/signup` and `/welcome` addresses.

## Privacy

The Privacy Policy and privacy label describe all of this publicly. Change them in
the same commit as the code.

- Off when the browser sends Do Not Track, and on `/portal/*`, `/sign/*`,
  `/sso/callback` and `/auth/handoff`.
- Addresses are cleaned first: query strings are dropped except campaign
  parameters, and record ids become `:id` (`frontend/src/lib/analyticsPrivacy.js`).
- Ids left on devices by earlier versions are deleted on the next visit.

## Swapping providers

Replace the SDK calls inside the two `analytics.js` files (frontend + backend)
with your tool's SDK (Mixpanel, Amplitude, Sentry, …). The rest of the app only
imports `identify / track / trackPageview / captureError`, so no other file
changes.
