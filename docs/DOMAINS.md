# Website and workspace domains

| Domain | Serves |
|---|---|
| `executiveui.com` (and `www.`) | Home page, enterprise sign-up (`/signup`), legal pages |
| `app.executiveui.com` | Sign-in (`/login`, `/login?mode=employee`), Paddle checkout (`/onboarding`, `/welcome`), the whole workspace |

One frontend build serves both hostnames. It reads the hostname and sends any page that belongs to the other domain there.

## What happens at sign-up

1. On `executiveui.com/signup`, the person enters their details and verifies their email.
2. The enterprise is created, and the website asks the API for a **one-time hand-off code**: 60 seconds, single use, stored only as a hash.
3. The browser goes to `app.executiveui.com/auth/handoff?code=…`. The workspace trades the code for its own session, removes the code from the address bar, and opens Paddle checkout for the chosen plan.
4. After Paddle confirms the subscription, the workspace opens.

No session token appears in a URL, and the website keeps nobody signed in.

## Configuration

**Frontend `.env` (build time):**
```
VITE_SITE_ORIGIN=https://executiveui.com
VITE_APP_ORIGIN=https://app.executiveui.com
```
Leave both blank for a single domain. Local development works that way.

**Backend `.env`:**
```
FRONTEND_URL=https://app.executiveui.com      # email links, OAuth and checkout returns
CORS_ORIGINS=https://executiveui.com,https://app.executiveui.com   # only if the API is on its own host
```

## Outside the code

- **DNS:** point `executiveui.com`, `www.executiveui.com` and `app.executiveui.com` at the frontend host, with TLS certificates for all three.
- **API routing:** route `/api` on both hostnames to the backend. Or put the API on its own host, set `VITE_API_BASE_URL` to it and fill in `CORS_ORIGINS`.
- **Paddle:** approve `app.executiveui.com` as a checkout domain. Approve `executiveui.com` as the website domain.
- **OAuth apps** (Google, Microsoft, Slack, Zoom and so on): redirect URLs use `FRONTEND_URL` and `APP_URL`, so register the app-domain versions.
