/**
 * Background jobs when several copies of the server are running.
 *
 * Every copy has the same timers. Before a job runs, the copy takes a lease in
 * the JobLease table, so only one of them does the work. The lease is renewed
 * while the job runs; if that copy dies, the lease lapses within LEASE_SECONDS
 * and another copy takes over. The database clock decides, so servers whose own
 * clocks disagree can't both hold it.
 *
 * `nextDueAt` is kept in the database too, so a daily job stays daily however
 * many copies there are and however often they are redeployed. A failed job is
 * due again at the next tick.
 */
import prisma from "../config/database.js";
import { jobFailed } from "./analytics.js";
import { INSTANCE_ID, isDraining } from "./instance.js";
import { log } from "./logger.js";
import { runUnscoped } from "./tenantContext.js";

const LEASE_SECONDS = 120;
const HOUR = 3_600_000;

/** Take the lease. False when another copy holds it or the job isn't due. */
export async function claimJob(name, owner = INSTANCE_ID, seconds = LEASE_SECONDS) {
  const rows = await runUnscoped(async () => prisma.$queryRaw`
    INSERT INTO "JobLease" ("name", "owner", "expiresAt", "lastStartedAt")
    VALUES (${name}, ${owner}, (now() AT TIME ZONE 'UTC') + make_interval(secs => ${seconds}::int), now() AT TIME ZONE 'UTC')
    ON CONFLICT ("name") DO UPDATE
      SET "owner" = EXCLUDED."owner", "expiresAt" = EXCLUDED."expiresAt", "lastStartedAt" = EXCLUDED."lastStartedAt"
      WHERE ("JobLease"."expiresAt" IS NULL OR "JobLease"."expiresAt" < (now() AT TIME ZONE 'UTC'))
        AND ("JobLease"."nextDueAt" IS NULL OR "JobLease"."nextDueAt" <= (now() AT TIME ZONE 'UTC'))
    RETURNING "name"`);
  return rows.length > 0;
}

const renew = (name, owner, seconds) => runUnscoped(async () => prisma.$executeRaw`
  UPDATE "JobLease" SET "expiresAt" = (now() AT TIME ZONE 'UTC') + make_interval(secs => ${seconds}::int)
  WHERE "name" = ${name} AND "owner" = ${owner}`);

/** Give the lease back. Does nothing if another copy has taken it since. */
export const finishJob = (name, { owner = INSTANCE_ID, error = null, gapMs = 0 } = {}) => runUnscoped(async () => (error
  ? prisma.$executeRaw`
    UPDATE "JobLease" SET "expiresAt" = NULL, "owner" = NULL, "lastFinishedAt" = now() AT TIME ZONE 'UTC', "lastError" = ${String(error).slice(0, 500)}
    WHERE "name" = ${name} AND "owner" = ${owner}`
  : prisma.$executeRaw`
    UPDATE "JobLease" SET "expiresAt" = NULL, "owner" = NULL, "lastFinishedAt" = now() AT TIME ZONE 'UTC', "lastOkAt" = now() AT TIME ZONE 'UTC',
      "lastError" = NULL, "nextDueAt" = "lastStartedAt" + make_interval(secs => ${gapMs / 1000}::double precision)
    WHERE "name" = ${name} AND "owner" = ${owner}`));

/** Run `job` if this copy gets the lease. */
export async function runLeased(name, job, { everyMs = 0, owner = INSTANCE_ID, seconds = LEASE_SECONDS } = {}) {
  if (!(await claimJob(name, owner, seconds))) return { skipped: "not due, or running on another server" };
  const beat = setInterval(() => { renew(name, owner, seconds).catch(() => {}); }, (seconds * 1000) / 4);
  beat.unref?.();
  try {
    const result = await job();
    // Slightly early, so a timer that fires a moment sooner next time still runs.
    await finishJob(name, { owner, gapMs: everyMs * 0.95, error: result?.error });
    return result;
  } catch (e) {
    await finishJob(name, { owner, error: e.message }).catch(() => {});
    throw e;
  } finally {
    clearInterval(beat);
  }
}

const active = new Set();

/**
 * Run a job every `everyMs`, on one copy of the server at a time. Jobs rarer
 * than hourly are offered hourly, so one that was missed or failed isn't left
 * for a whole day. Returns the function that stops it.
 */
export function scheduleJob(name, job, { everyMs, firstMs = everyMs }) {
  let running = null;
  const tick = () => {
    if (running || isDraining()) return;
    running = runLeased(name, job, { everyMs })
      .catch(jobFailed(name))
      .finally(() => { active.delete(running); running = null; });
    active.add(running);
  };
  const first = setTimeout(tick, firstMs);
  const timer = setInterval(tick, Math.min(everyMs, HOUR));
  first.unref?.();
  timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}

/** Wait for jobs in progress, at most `ms`. For shutting down. */
export async function jobsFinished(ms) {
  if (!active.size) return true;
  let timer;
  const done = await Promise.race([
    Promise.allSettled([...active]).then(() => true),
    new Promise((r) => { timer = setTimeout(() => r(false), ms); }),
  ]);
  clearTimeout(timer);
  if (!done) log.warn("jobs_interrupted", { count: active.size });
  return done;
}
