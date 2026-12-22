# Operations

## Turning it on

Each step works on its own and can be undone. Do 1–4 first: they fix the two risks that can lose data today.

1. **Deploy this release.** Without new settings it behaves as before.
2. **Files.** Create a bucket in Railway and set on ExecUI: `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, as references to the bucket's variables. *Undo: remove `S3_BUCKET`, after copying the files back.*
3. **Point-in-time recovery** on Postgres. Railway backs the volume up and redeploys the database, so expect a short interruption. *Undo: turn it off.*
4. **Outside backups.** Create a bucket at another provider and set the `BACKUP_*` settings listed in `backend/.env.example`. Then use Infrastructure → Back up now → Test latest.
5. **Deployments.** Health check path `/health/ready`, timeout 300 seconds, draining 30 seconds. *Undo: clear them.*
6. **Staff access.** Set `STAFF_EMAILS`, `INFRA_ALERT_EMAILS` and `HEALTH_TOKEN`. Sign in again and turn on two-factor sign-in.
7. **Rehearse the cluster** in a separate Railway environment with made-up data: convert, run the drills in [TEST_RESULTS.md](TEST_RESULTS.md), and write the results there.
8. **Convert the production database.** Connections drop during the conversion and the cluster needs about two minutes to start, so choose a quiet hour and tell customers. The database address changes: check that ExecUI's `DATABASE_URL` refers to the new cluster service. Then set `EXPECT_DATABASE_STANDBY=true`. *Undo: Railway can revert to a single server. Volumes left behind are billed until deleted.*
9. **Second ExecUI copy.** Set replicas to 2. *Undo: set it to 1.*

## Deploying a release

Merge to `main`. Railway builds one image and both copies run it. A new copy gets visitors only after `/health/ready` succeeds, which includes the database migrations. If a migration fails, the previous release stays up. A copy told to stop keeps accepting requests for 4 seconds (`LINGER_SECONDS`) while reporting "not ready", then finishes what it has (`DRAIN_SECONDS`, 20). Together they must stay below Railway's 30.

**During a deployment the old and new release share the database.** So a migration must not break the release before it: add columns first, and remove or rename old ones in a later release.

## Backups

| | Point-in-time recovery | Outside backup |
|---|---|---|
| Where | Railway bucket | Another provider |
| How often | Continuously | Daily, or on request |
| Kept | About 4 weeks | 30 days (`BACKUP_KEEP_DAYS`), never fewer than 7 backups |
| Use for | Undoing a mistake | Railway or the account being lost |
| Tested | By hand, every three months | After every backup |

"Restored and checked" means the backup was restored into a new empty database and every table's row count matched. That needs `RESTORE_TEST_DATABASE_URL`, a PostgreSQL 18 server that isn't production; the test refuses to use the production server. Without it, a backup is only opened and its contents listed.

Uploaded files are copied to the same outside bucket. A file deleted in ExecUI is removed from the backups after `BACKUP_KEEP_DAYS`.

## Monitoring

**Infrastructure page** (Account → Infrastructure, staff only): status, running copies, jobs, backups, events.

| Address | For | Answer |
|---|---|---|
| `/health/live` | Is the process alive | Never checks the database |
| `/health/ready` | Deployments and outside monitors | 503 while starting, stopping or without a database |
| `/health/database` | Outside monitors | 503 unless changes can be saved |
| `/health/replication` | Outside monitors | Needs `Authorization: Bearer <HEALTH_TOKEN>` |

Alerts go to `INFRA_ALERT_EMAILS` when a status changes. ExecUI can't report its own total outage, so also point an outside uptime monitor at `https://app.executiveui.com/health/ready`, every minute, alerting after three failures.

| Alert | Meaning | Do |
|---|---|---|
| Standby promoted | A failover happened | [After a failover](RUNBOOK.md#after-an-automatic-failover) |
| Standby: more than 60 seconds behind, or none | A failure now could lose data or stop service | Check the Postgres services in Railway. Avoid heavy imports |
| Database read-only | Connected to a standby | [Manual failover](RUNBOOK.md#manual-failover) |
| Backups: over 30 hours old, or failed | | Read the error on the page, then Back up now |
| Application: one copy | No spare | Check ExecUI's replicas and logs |
