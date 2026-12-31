# Infrastructure audit

Read from Railway and the code on 22 December 2026. Nothing was changed.

## What runs today

```
Visitors ─ Cloudflare DNS ─ Railway edge (TLS, CDN)
                              │
                              ▼
                     ExecUI (1 copy, iad)  ── Resend, Dodo Payments, AI provider, Google, Slack, Zoom, PostHog
                        │            │
                        ▼            ▼
              PostgreSQL 18.7     Redis 8.2
              (1 server, iad)     (1 server, iad)
```

| Part | Facts |
|---|---|
| Hosting | Railway, Hobby plan, one environment (production), one region (`iad`, US East) |
| Application | One container built from the root `Dockerfile`: API, website and background jobs together. 176–305 MB memory, almost no CPU |
| Traffic | About 319,000 requests from 16 to 22 December; 10 were 502 errors |
| Database | One server, 17 MB of data on a 500 MB volume, 3 of 500 connections in use. Not reachable from the internet |
| Redis | Cached answers only. Losing it slows ExecUI and loses nothing |
| Domains | `executiveui.com`, `app.executiveui.com` |
| Cost | $5.27 this period |

## Problems found, most serious first

1. **No database backups.** No schedule, no manual backup, no point-in-time recovery. A mistake or a lost volume would lose every customer's data.
2. **Uploaded files are temporary.** The application has no volume or bucket, so avatars, documents and attachments are erased at each deployment. There were about 15 deployments between 16 and 20 December. The request logs show no uploaded file being opened in that time, so little or nothing seems to have been lost yet.
3. **No deployment health check.** Railway sends visitors to a new release as soon as it starts, working or not.
4. **Single points of failure:** the application, the database and the region.

## What stopped ExecUI from running as several copies

| Part | Before | Now |
|---|---|---|
| Uploaded files | Folder on one machine | Shared bucket when configured; same addresses |
| Background jobs | Eight jobs ran on every copy, so reminders and imports could happen twice | One copy at a time, with takeover if it dies |
| Sign-in limits | Counted per copy | Counted together in Redis |
| Live notifications | Reached only people on the same copy | Passed between copies through Redis |
| Shutdown | Requests in progress were cut off | Finished first |
| Database failover | First refused connection was an error | Waits up to 10 seconds; never repeats a change that may have been saved |
| Sessions | In the database | Unchanged: people stay signed in when a server fails |
| Email campaigns, journeys, reports, social posts | Already claimed one at a time in the database | Unchanged |

Still counted per copy: the general limit of 600 requests a minute per address, and the limits on public marketing forms. With two copies these allow up to twice as many requests.

Workflow automations run on the copy that saved the change. If that copy dies in the same moment, the change is kept but its automation may not run.
