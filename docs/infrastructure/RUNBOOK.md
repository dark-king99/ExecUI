# Disaster recovery runbook

Work from the top. Write down times as you go.

## What is wrong?

1. Open `https://app.executiveui.com/health/live`. No answer: the application or Railway is down.
2. Open `/health/database`. "down": the database is the problem.
3. Look at <https://status.railway.com>.
4. If you can sign in, open Account → Infrastructure.

| You see | Go to |
|---|---|
| Live works, database down for over 2 minutes | [Manual failover](#manual-failover) |
| Nothing answers, Railway reports no incident | [Application down](#application-down) |
| Railway incident, no end in sight | [Railway is lost](#railway-is-lost) |
| Data is wrong or missing, the system works | [Undo a mistake](#undo-a-mistake) |

## Automatic failover

Applies once the database is a cluster. No one needs to act.

1. The leader stops renewing its lease. The others agree it is gone.
2. The most up-to-date standby is promoted. The old leader can't accept changes without the lease.
3. HAProxy sends connections to the new leader.
4. ExecUI holds requests for up to 10 seconds and carries on. A change whose connection broke at that moment shows an error and isn't repeated, because it may already be saved.
5. The event is recorded and emailed.

If an ExecUI copy fails, the other one serves everyone. Railway restarts the failed one. People stay signed in.

### After an automatic failover

1. Infrastructure page: Database "Working", standby "Working".
2. Sign in, open a customer record, save a small change.
3. Read the old leader's logs in Railway for the cause.
4. Note the time and cause in this folder.

## Manual failover

Only when the cluster hasn't recovered by itself after 2 minutes, or for planned work.

- Railway → the Postgres cluster → the standby that is furthest ahead → **Make primary**.
- Or: `railway postgres ha switchover --service postgres --to postgres-replica-1`

**Never** promote a server by running `pg_promote` or `pg_ctl promote` yourself. That goes around the lease and can create two primaries.

**Don't** promote a standby that is more than 60 seconds behind unless the leader is lost for good. Those changes would be gone.

## Failback

There is no hurry: all database servers are equal. Never automatic.

1. The old leader rejoins as a standby and copies what it missed. It can't overwrite newer data.
2. Wait until the Infrastructure page shows every standby receiving changes, 0 seconds behind.
3. Back up now, and wait for "Saved".
4. In a quiet hour, use **Make primary** on the original server.
5. Check as in "After an automatic failover".

If the old leader doesn't rejoin, leave it alone. Service isn't affected. Take it out and let Railway create a new standby.

## Application down

1. Railway → ExecUI → Deployments → latest logs.
2. Started after a release: on the last good deployment, choose **Rollback**. The database isn't rolled back; releases are written to work with it.
3. Otherwise: **Restart**.

## Undo a mistake

1. Find the time just before it, from the audit log.
2. Railway → Postgres → Backups → restore to that time. **This replaces the database as a whole. Everything saved since is lost.** Take a backup first.
3. For a few records, restore the outside backup into a separate database instead and copy those records back.

## Railway is lost

Target: working again within a day, with data from the last daily backup.

You need: the repository, `BACKUP_ENCRYPTION_KEY`, the backup bucket's keys, and the values of ExecUI's settings. **`SECRETS_KEY` must be the same as before**, or customers' connected accounts and two-factor sign-in stop working. Keep all of these in a password manager, outside Railway.

1. Create a PostgreSQL 18 server, a bucket and a container host at another provider.
2. Download the newest file under `database/` in the backup bucket.
3. In `backend/`, with `BACKUP_ENCRYPTION_KEY` set:

   ```
   node scripts/open-backup.mjs 2026-12-22T03-00-00-000Z.enc database.dump
   pg_restore --no-owner --no-privileges --exit-on-error --dbname="$NEW_DATABASE_URL" database.dump
   ```

4. Files: with the `BACKUP_S3_*` and new `S3_*` settings, run `node scripts/restore-files.mjs`.
5. Build the `Dockerfile`, set the settings, start it, and check `/health/ready`.
6. Sign in on its temporary address and check a few customers.
7. In Cloudflare, point `executiveui.com` and `app.executiveui.com` at the new host.
8. Make sure the old system can't come back and accept changes: remove its domains in Railway.

Practise steps 1 to 6 twice a year.
