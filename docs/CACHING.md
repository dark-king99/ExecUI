# Caching and CDN

| Layer | Holds | Until |
|---|---|---|
| Cloudflare (once set up) | Scripts, styles, images, video, avatars and logos | See "What a CDN may keep" |
| Response cache | A person's answer from a read-only API route | Its data changes, or 60 seconds |
| Query cache | Company-wide figures (Overview, analytics, summaries), and everyone's plan, department and permissions | Its data changes, or 60 seconds |
| Browser (`useApi`) | What's on screen | Any save, or returning to the tab |

The response and query caches live in Redis when `REDIS_URL` is set, and in the server's memory otherwise.

## How an answer stays correct

Nobody clears the cache by hand. `backend/src/config/database.js` reports every table a request reads and every table a write changes. Each table has a version number per organization, and a cached answer is used only while the versions it was built from are current. A new deal clears that organization's deal figures, and nothing else.

- Answers are stored per organization, person, role and full address. Only figures that are the same for everyone in an organization are shared.
- The sign-in and subscription checks run before the cache. Role, department, permission and plan changes apply on the next request.
- If Redis is down, the app reads from the database. It doesn't use memory instead, because two servers couldn't see each other's changes.
- Pay, credentials, sessions, billing, search, downloads and ExecAI are never cached.
- `X-Cache: HIT` or `MISS` on an API response shows what happened.

### When you add code

- **New read-only route:** covered if its module is listed in `CACHED` at the end of `backend/src/lib/cache.js`. Add sensitive paths to `NEVER`.
- **Expensive company-wide query:** wrap it in `shared("module.name", tenantId, params, () => …)`. The result must be plain JSON and must not depend on who is asking.
- **Raw SQL that writes:** call `noteWrite(tenantId, ["Model"])` afterwards. Raw SQL doesn't name its tables, so the cache can't see it.
- **Editing the database by hand:** can take up to 60 seconds to show.

## Set up Redis on Railway

Redis is billed by usage on Railway.

1. In the project, choose **Create → Database → Redis**. Keep it in the same project and region as the app.
2. In the **app service → Variables**, add `REDIS_URL` with the value `${{Redis.REDIS_URL}}`. That is the private address; don't use the public one.
3. Optional: set the Redis `maxmemory-policy` to `allkeys-lru`, so it drops old answers when full.
4. Redeploy, then open `https://app.executiveui.com/api/health`. It should show `"cache":{"store":"redis","up":true}`.

With one server, memory alone works and is slightly faster. Redis is needed once you run more than one, and it keeps answers across restarts.

**Before running more than one server:** the sign-in rate limits (`ratelimit.middleware.js`) and live notifications (`lib/sse.js`) still live in one server's memory. Both need moving to Redis first.

## Set up Cloudflare

1. Add `executiveui.com` to Cloudflare. Compare the DNS records it imports with your current ones, especially the email records (MX, SPF, DKIM), before you change the nameservers.
2. Change the nameservers at your domain registrar to the two Cloudflare gives you.
3. Under **SSL/TLS**, choose **Full (strict)**. *Flexible* causes a redirect loop.
4. Once Railway shows each domain as active, switch `executiveui.com`, `www` and `app` to **Proxied** (orange cloud). Leave email records as **DNS only**.
5. Leave these off: **Rocket Loader** (it can break Paddle checkout) and any **Cache Everything** rule (it could show one person's page to another). If you use **Bot Fight Mode**, check that Paddle's webhook still arrives.
6. Reload a page twice. In the browser's network panel, files under `/assets/` should show `cf-cache-status: HIT`.

The default caching level is right: Cloudflare keeps files by type and follows the headers below. The app recognizes Cloudflare's addresses and reads the visitor's real address from behind them, which rate limits and Paddle's webhook check rely on. If Cloudflare changes its [published ranges](https://www.cloudflare.com/ips/), update `backend/src/lib/httpCaching.js`.

Optional: customer help centres are the same for every visitor and allow one minute of caching, but Cloudflare doesn't keep JSON by default. To include them, add a **Cache Rule** for paths starting `/api/portal/`: *Eligible for cache*, with Edge TTL *Use cache-control header if present, bypass cache if not*.

### What a CDN may keep

| Content | Lifetime |
|---|---|
| `/assets/*` (scripts, styles) | 1 year; the file name changes with every release |
| Logos, icons, video | 1 day. After replacing one under the same name, purge it in Cloudflare |
| Avatars and organization logos | 7 days |
| Help centre home and index | 1 minute |
| Web pages | Re-checked every time, so releases show at once |
| Other uploads (documents, attachments, marketing files) | The person's browser only |
| All other API answers | The person's browser only, re-checked every time |

## Settings

| Variable | Default | |
|---|---|---|
| `REDIS_URL` | none | Blank keeps the cache in memory |
| `CACHE_TTL_SECONDS` | 60 | Longest an unchanged answer is kept |
| `CACHE_MEMORY_MB` | 64 | Memory limit when there's no Redis |
| `CACHE_DISABLED` | none | `true` turns it off |
| `DB_POOL_MAX` | 20 | Queries one server runs at once. Servers × this must stay under the database's connection limit |
| `RATE_LIMIT_PER_MIN` | 600 | Requests per minute from one internet address. Everyone in an office usually shares one address, so raise it for large customers |
