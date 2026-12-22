# Target architecture

```
                     Visitors
                        │
              Cloudflare DNS (unchanged)
                        │
          Railway edge: TLS, picks a running copy
                 ┌──────┴──────┐
                 ▼             ▼
             ExecUI 1       ExecUI 2         same release, no files of their own
                 └──────┬──────┘
        ┌───────────────┼────────────────┐
        ▼               ▼                ▼
   HAProxy ×3        Redis          Files bucket
        │          (disposable)
        ▼  only ever to the leader
  PostgreSQL leader ──► standby 1, standby 2      etcd ×3 decide who leads
        │
        ├── every change log ──► Railway bucket (point-in-time recovery, ~4 weeks)
        └── daily, encrypted ──► bucket at another provider (30 days)
```

## Decisions

**Railway's own PostgreSQL cluster instead of a controller we write.** It uses Patroni with a three-member etcd group. A server leads only while it holds a lease that the majority agrees on, and a server that loses the lease stops accepting changes. That is what prevents two primaries. It also means there is no single failover controller to fail. A controller of our own would be new, less tested, and a single point of failure.

**The application runs as two equal copies, not one active and one asleep.** Both write through HAProxy to the one leader, so there is still exactly one place where data changes. An idle spare would cost the same and nobody would know whether it worked until the day it was needed.

**Traffic moves by health, not DNS.** Railway's edge sends each request to a running copy. DNS never changes.

**No failover because of other companies.** Email, AI, payment and sign-in providers are not part of any health check.

### State names in the original specification

| Specification | Here |
|---|---|
| PRIMARY_ACTIVE, STANDBY_READY | Database "Working", standby "Working" on the Infrastructure page |
| PRIMARY_DEGRADED, FAILOVER_DETECTED, FAILOVER_VALIDATING, DATABASE_PROMOTION | Decided inside Patroni |
| TRAFFIC_SWITCHING | HAProxy follows the leader |
| SECONDARY_ACTIVE | Recorded as "A standby database was promoted to primary" and emailed |
| PRIMARY_RECOVERING | The old leader rejoins as a standby |
| FAILBACK_* | "Make primary" in Railway. Always a person's decision |
| RECOVERY_FAILED | Standby shows "Problem" |

## Sizes

| Part | Copies | Expected memory each |
|---|---|---|
| ExecUI | 2 | 0.3 GB |
| PostgreSQL | 3 | 0.1 GB |
| etcd | 3 | 0.05 GB |
| HAProxy | 3 | 0.03 GB |
| Redis | 1 | 0.01 GB |

One ExecUI copy can carry today's load several times over, so losing one does not overload the other. Each copy opens at most 20 database connections (`DB_POOL_MAX`) out of 500.

## Targets

| | Target | Basis |
|---|---|---|
| Recovery time | 5 minutes at most | Local exercise: users waited up to 2.6 seconds. **Not yet measured on Railway** |
| Data loss, server failure | 1 minute at most | Local exercise: one change lost in one of six crashes. Expect up to about a second of changes. Railway's documentation doesn't say whether its replication is synchronous |
| Data loss, provider lost | 24 hours at most | Daily outside backup |

## What this does not protect against

- **A Railway-wide or whole-region outage.** Everything above is at one provider, and Railway's documentation doesn't say cluster members can be placed in different regions. Recovery then means restoring the outside backup elsewhere, which takes hours. A second live provider would shorten that, at several times the cost and effort.
- **A bad change made by a person or a bug.** Replication copies it at once. Point-in-time recovery is the answer.

## Security

- The database and Redis stay on Railway's private network. No public port is opened.
- Backups are encrypted before they leave (AES-256-GCM). The other provider can't read them. **Keep a copy of `BACKUP_ENCRYPTION_KEY` in a password manager: without it the backups are useless.**
- Give the backup bucket its own keys, limited to that bucket.
- The Infrastructure page answers "Not found" to everyone except SUL TECH staff with a proven email address. Actions also need two-factor sign-in and are recorded in the audit log. It shows names of missing settings, never values.
- Public health addresses say only up or down.
- Tenant isolation is unchanged: the same guard applies to every query on every copy.

## Cost

Estimates from Railway's prices ($10 per GB of memory, $20 per vCPU, $0.15 per GB of volume and $0.015 per GB of bucket, each per month) and the memory above. Actual use is billed, so check the first bill.

| Addition | Per month, about |
|---|---|
| Files bucket and point-in-time recovery | under $0.50 |
| Second ExecUI copy | $3 |
| Two standby databases, etcd and HAProxy | $4–8 |
| Outside backup bucket | $0 to $1 at today's size |
| **Total on top of today's ~$5** | **$8–13** |

The Pro plan ($20 a month, including $20 of use) isn't required for any of this. It adds scheduled volume backups and copies in several regions.
