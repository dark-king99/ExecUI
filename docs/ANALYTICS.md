# Product Analytics & User-Activity Tracking

ExecUI can stream real user-behavior data to an external analytics tool so you
can answer the three questions that matter for improving the product:

| Question | What answers it | Where it comes from |
|---|---|---|
| **Where did the user stop?** | Pageview **funnels** & drop-off | SPA pageviews on every route change |
| **What didn't they understand?** | **Session replay**, heatmaps, rage/dead clicks | Autocapture + session recording |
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
2. **Frontend** — set in `frontend/.env`:
   ```
   VITE_POSTHOG_KEY=phc_xxx
   VITE_POSTHOG_HOST=https://us.i.posthog.com   # or eu / your self-host
   VITE_ANALYTICS_CAPTURE_PII=false             # names/emails off by default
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

## What gets captured

**Frontend** (`frontend/src/lib/analytics.js`)
- `$pageview` on every route change → build funnels to see the exact step users
  abandon (e.g. signup → plan → first feature).
- `$pageleave` → time on page and bounce rate.
- **Autocapture** of clicks and **session replay**, with all text, inputs and
  images masked → watch where people hesitate or rage-click. Give an element a
  `data-testid` or `id` to recognise it in autocapture.
- `identify` on login (user id; role + plan as properties; company as a group),
  `reset` on logout.
- `$exception` for UI crashes (via the Error Boundary) and uncaught
  errors/rejections → which screen/component breaks.
- A `logged_in` funnel anchor event. Add more with
  `import { track } from "lib/analytics"; track("event_name", { ...props })`.

**Backend** (`backend/src/lib/analytics.js`)
- `$exception` for every **5xx**, from the error middleware and from routes that
  answer through `sendError`, tagged with the `route` pattern
  (`GET /api/crm/deals/:id`), `status`, `requestId`, and the user/company ids, so
  a failing API route lands next to the user's replay. No request bodies or PII.
- `$exception` for background jobs, tagged `job`, at most one per job every ten
  minutes.
- Product events: `enterprise_created`, `plan_activated`, `member_invited`,
  `execai_run_finished`, `execai_action_finished` (action, outcome, risk), plus the
  CRM, document, workflow, approval and integration events. ExecAI events never
  include the question or the answer.
- `$ai_generation` for each AI call: model, tokens, latency, status. No prompts.
- `capture(distinctId, event, props)` is available for server-side product
  events.

## Dashboards and alerts

Set up in the PostHog project, not in this repository. All are limited to
`environment = production`.

| Dashboard | Shows |
|---|---|
| [Sign-up and growth](https://us.posthog.com/project/651119/dashboard/2515805) | Sign-up funnel, companies that start a plan, visitors and where they come from |
| [Errors and speed](https://us.posthog.com/project/651119/dashboard/2515806) | Errors per hour, top errors, failing routes and jobs, page speed |
| [Product usage and ExecAI](https://us.posthog.com/project/651119/dashboard/2515807) | Active people and companies, most opened pages, ExecAI outcomes, failed AI calls |

Two alerts are checked hourly and go to the project owner by email:

- **New error on the live site:** an error not seen in the previous 90 days.
- **More than 20 errors in an hour.**

Renaming an event or property in the code breaks the chart that uses it. The
sign-up funnel also depends on the `/signup` and `/welcome` addresses.

## Privacy & compliance

- **Opt-in by keys** — off unless configured.
- **Respects Do-Not-Track** and an explicit opt-out
  (`localStorage.analytics_opt_out = "1"`).
- **No PII by default** — only ids, role, and plan leave the app. Names/emails
  require `VITE_ANALYTICS_CAPTURE_PII=true`.
- **Replay masks all text, inputs and images**; add `data-private` to block an
  element entirely.
- **Addresses are cleaned** before sending: query strings are dropped except
  campaign parameters, so sign-in codes, magic links and search text never leave
  the browser (`frontend/src/lib/analyticsPrivacy.js`).
- **Off on customer-facing and credential pages:** `/portal/*`, `/sign/*`,
  `/sso/callback`, `/auth/handoff`.
- Deleting a user/tenant purges their in-app data (see `PRODUCTION_READINESS.md`
  §8); configure matching retention in your PostHog project.

## Swapping providers

Replace the SDK calls inside the two `analytics.js` files (frontend + backend)
with your tool's SDK (Mixpanel, Amplitude, Sentry, …). The rest of the app only
imports `identify / track / trackPageview / captureError`, so no other file
changes.
