# Website and workspace domains

| Domain | Serves |
|---|---|
| `executiveui.com` (and `www.`) | Home page, enterprise sign-up (`/signup`), **Paddle checkout** (`/onboarding`, `/welcome`, `/checkout`), legal pages |
| `app.executiveui.com` | Sign-in (`/login`, `/login?mode=employee`), the whole workspace |

The same container (API and built frontend together) serves every hostname. The frontend reads the hostname and sends any page that belongs to the other domain there.

Paddle checkout only ever opens on the website, so the website is the **only domain Paddle needs to approve**.

## Search engines

The API server generates `/robots.txt` and `/sitemap.xml` (`backend/src/lib/publicPages.js`) from `SITE_URL` and `FRONTEND_URL`.

- **Website:** the sitemap lists the home page, sign-up and the legal pages. Checkout steps, signing links and customer portals are not listed.
- **Workspace domain:** `robots.txt` asks crawlers to stay out, and there is no sitemap.

When you add a public page to `SITE_PATHS` in `frontend/src/lib/domains.js`, also add it to `PUBLIC_PAGES` (or `UNLISTED_PAGES`). Give listed pages a title and description in `frontend/src/lib/pageMeta.js`. A test fails if you forget either.

## Sign-in addresses

- Opening a workspace page while signed out goes to `/login?next=…`, and back to that page after signing in.
- **Create Enterprise** on the workspace domain goes to `executiveui.com/signup`.

## Flows

**New enterprise**
1. On `executiveui.com/signup`, the person enters their details and verifies their email.
2. Paddle checkout opens on `executiveui.com`. The trial means nothing is charged today.
3. Paddle confirms the subscription.
4. The website asks the API for a one-time hand-off code: 60 seconds, single use, stored only as a hash. It sends the browser to `app.executiveui.com/auth/handoff?code=…`.
5. The workspace trades the code for its own session and opens. No session token appears in a URL, and the website keeps nobody signed in.
6. The person who created the enterprise sees the intro film (`frontend/public/ExecUI-logo-intro-black.mp4`) once, then the workspace. `User.introPending` is set at sign-up and cleared by `POST /api/auth/intro/claim`, so it never repeats on any device. If the film can't play, the workspace opens without it.

**Changing plan from inside the workspace**
1. Billing on `app.executiveui.com` sends the browser to `executiveui.com/checkout?_ptxn=…&return=billing`.
2. Paddle checkout runs there.
3. Paddle returns the person to `app.executiveui.com/account/billing?checkout=success`, or to `?checkout=cancelled`.

## Variables (one Railway service, one environment)

| Variable | Value | Notes |
|---|---|---|
| `VITE_SITE_ORIGIN` | `https://executiveui.com` | Baked into the frontend at build time, so redeploy after changing it |
| `VITE_APP_ORIGIN` | `https://app.executiveui.com` | Baked into the frontend at build time, so redeploy after changing it |
| `FRONTEND_URL` | `https://app.executiveui.com` | Email links, OAuth returns, the Billing return |
| `SITE_URL` | `https://executiveui.com` | Paddle checkout links |

- The Dockerfile declares every `VITE_` variable as a build argument, because Railway only passes variables into a Docker build when they're declared.
- `CORS_ORIGINS` isn't needed. The API answers on the same hostname as each page.

## DNS (Railway)

1. In Railway, open the service, then **Settings → Networking → Custom Domain**. Add `app.executiveui.com`, next to the `executiveui.com` and `www.executiveui.com` domains already there.
2. Railway shows a **CNAME target** (something like `xxxx.up.railway.app`). It may also show a **TXT** record to prove you own the domain.
3. At the company that hosts the DNS for `executiveui.com`, add:
   - **Type** CNAME, **Name / Host** `app`, **Value** the Railway target, **TTL** automatic;
   - the TXT record, if Railway showed one, exactly as given.
4. If the DNS is on **Cloudflare**, set the record to **DNS only** (grey cloud) until Railway shows the domain as active and its certificate is issued. If you switch the proxy on afterwards, set Cloudflare's SSL mode to *Full*.
5. Wait until Railway marks `app.executiveui.com` as active. That takes minutes, occasionally up to a few hours while DNS spreads. Then open `https://app.executiveui.com/login`.

## Other services

- **Paddle:** keep `executiveui.com` approved, and set the default payment link to `https://executiveui.com/checkout`. `app.executiveui.com` needs no approval.
- **OAuth apps** (Google, Microsoft, Slack, Zoom): their redirect URLs use `FRONTEND_URL` and `APP_URL`, so register the app-domain versions.
