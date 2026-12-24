/**
 * Infrastructure checks: is each part working, and would we notice if not?
 *
 * One copy of the server runs them every minute (lib/jobs.js). A change of
 * status is recorded as an event and emailed to INFRA_ALERT_EMAILS. Outside
 * services such as email, AI or payment providers are deliberately not checked:
 * their outages are no reason to fail over.
 *
 * Failover itself is done by the database cluster's own leader election, not
 * here. This only watches.
 */
import prisma from "../../../config/database.js";
import { redis, redisConfigured, within } from "../../../lib/redis.js";
import { bucket } from "../../../lib/storage.js";
import { INSTANCE_ID, REGION, RELEASE, STARTED_AT, isDraining } from "../../../lib/instance.js";
import { sendEmail } from "../../../lib/email.js";
import { log } from "../../../lib/logger.js";
import { runUnscoped } from "../../../lib/tenantContext.js";
import { backupsConfigured } from "./backups.js";

const LAG_WARN_S = 10;
const LAG_BAD_S = 60; // the most data we accept losing
const SEEN_MS = 60_000;
const HOUR = 3_600_000;
const ok = (detail, data) => ({ status: "ok", detail, data });
const warning = (detail, data) => ({ status: "warning", detail, data });
const critical = (detail, data) => ({ status: "critical", detail, data });
const off = (detail, data) => ({ status: "off", detail, data });

/** Role, timeline and standbys of the database we are connected to. */
export async function databaseState() {
  const started = Date.now();
  const [row] = await prisma.$queryRaw`
    SELECT pg_is_in_recovery() AS standby, current_setting('server_version') AS version,
           pg_postmaster_start_time() AS started, pg_database_size(current_database())::float8 AS bytes,
           (SELECT count(*)::int FROM pg_stat_activity) AS connections, current_setting('max_connections')::int AS max`;
  const latencyMs = Date.now() - started;
  if (row.standby) return { ...row, latencyMs, standbys: [] };
  const [{ timeline }] = await prisma.$queryRaw`SELECT substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8) AS timeline`;
  const standbys = await prisma.$queryRaw`
    SELECT application_name AS name, state, sync_state AS "syncState",
           pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)::float8 AS "bytesBehind",
           COALESCE(EXTRACT(EPOCH FROM replay_lag), 0)::float8 AS "secondsBehind"
    FROM pg_stat_replication WHERE application_name NOT ILIKE '%backup%' ORDER BY application_name`;
  return { ...row, latencyMs, timeline, standbys };
}

export function judgeReplication({ standbys }) {
  if (!standbys.length) {
    return process.env.EXPECT_DATABASE_STANDBY === "true"
      ? critical("No standby is connected. If the primary database fails now, nothing can take over.", { standbys })
      : off("There is no standby database. If the primary fails, service stops until it is restored.", { standbys });
  }
  const live = standbys.filter((s) => s.state === "streaming");
  const best = live.length ? Math.min(...live.map((s) => s.secondsBehind)) : Infinity;
  const say = `${live.length} of ${standbys.length} standby ${standbys.length === 1 ? "database" : "databases"} receiving changes`;
  if (best > LAG_BAD_S) return critical(live.length ? `${say}, but the closest is ${Math.round(best)} seconds behind` : "No standby is receiving changes", { standbys });
  if (live.length < standbys.length || best > LAG_WARN_S) return warning(`${say}; the closest is ${best.toFixed(1)} seconds behind`, { standbys });
  return ok(`${say}; the closest is ${best.toFixed(1)} seconds behind`, { standbys });
}

async function checkDatabase(state) {
  const data = { timeline: state.timeline, version: state.version, latencyMs: state.latencyMs, bytes: state.bytes, connections: state.connections, maxConnections: state.max, started: state.started };
  if (state.standby) return critical("Connected to a read-only database. Changes can't be saved.", data);
  if (state.connections > state.max * 0.8) return warning(`${state.connections} of ${state.max} connections are in use`, data);
  return ok(`Accepting changes; answered in ${state.latencyMs} ms`, data);
}

async function checkApp() {
  const rows = await prisma.serverInstance.findMany({ where: { lastSeenAt: { gte: new Date(Date.now() - SEEN_MS) }, status: "serving" } });
  const releases = new Set(rows.map((r) => r.release).filter(Boolean));
  const data = { copies: rows.length, regions: [...new Set(rows.map((r) => r.region).filter(Boolean))] };
  if (rows.length < 2) return warning("One copy of the application is running. If it stops, ExecUI is offline until it restarts.", data);
  if (releases.size > 1) return warning(`${rows.length} copies are running, on ${releases.size} different releases. That is normal during a deployment.`, data);
  return ok(`${rows.length} copies are running the same release`, data);
}

async function checkRedis() {
  if (!redisConfigured()) return off("Redis isn't set up. Sign-in limits and live notifications work per copy of the application.");
  const c = redis();
  if (!c) return warning("Redis can't be reached. ExecUI keeps working, more slowly, without it.");
  const started = Date.now();
  await within(c.ping(), 2000);
  return ok(`Answered in ${Date.now() - started} ms`);
}

async function checkFiles() {
  if (!bucket) {
    return process.env.NODE_ENV === "production"
      ? critical("Uploaded files are on this server's temporary disk and are lost at the next deployment. Set up a storage bucket.")
      : off("Uploaded files are kept in a folder on this machine.");
  }
  await bucket.check(AbortSignal.timeout(5000));
  return ok("The storage bucket can be reached");
}

async function checkBackups() {
  const set = backupsConfigured();
  if (!set.ok) return process.env.NODE_ENV === "production" ? critical(`No backups are being made: ${set.missing.join(", ")} not set`) : off("Backups aren't set up on this server");
  const [last, verified] = await Promise.all([
    prisma.backupRun.findFirst({ where: { status: "ok" }, orderBy: { startedAt: "desc" } }),
    prisma.backupRun.findFirst({ where: { verification: "restored" }, orderBy: { verifiedAt: "desc" } }),
  ]);
  const data = { lastAt: last?.startedAt ?? null, restoredAt: verified?.verifiedAt ?? null };
  if (!last) return warning("No backup has finished yet", data);
  const hours = Math.round((Date.now() - last.startedAt.getTime()) / HOUR);
  if (hours > 30) return critical(`The last good backup is ${hours} hours old`, data);
  if (last.verification === "failed") return critical("The latest backup failed its check", data);
  if (!verified) return warning("Backups are being made, but none has been restored as a test yet", data);
  if (Date.now() - verified.verifiedAt.getTime() > 8 * 24 * HOUR) return warning("No backup has been restored as a test for over a week", data);
  return ok(`Last backup ${hours < 1 ? "under an hour" : `${hours} hours`} ago; a restore was tested ${verified.verifiedAt.toISOString().slice(0, 10)}`, data);
}

export async function addEvent({ type, severity = "info", message, userId = null }) {
  await prisma.infraEvent.create({ data: { type, severity, message, userId } });
  log[severity === "info" ? "info" : "warn"]("infrastructure_event", { type, severity, message });
}

async function alert(subject, lines) {
  const to = (process.env.INFRA_ALERT_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!to.length) return;
  await sendEmail({ to, subject, text: lines.join("\n"), context: "infrastructure_alert" })
    .catch((e) => log.warn("infrastructure_alert_failed", { error: e.message }));
}

const LABEL = { app: "Application", database: "Database", replication: "Database standby", redis: "Redis", files: "Uploaded files", backups: "Backups" };

/** Run every check, save the results, and announce what changed. */
export const runChecks = ({ notify = alert } = {}) => runUnscoped(async () => {
  const now = new Date();
  const results = {};
  const state = await databaseState(); // unreachable: this throws, and the job is reported as failed
  const checks = {
    database: () => checkDatabase(state), replication: async () => judgeReplication(state),
    app: checkApp, redis: checkRedis, files: checkFiles, backups: checkBackups,
  };
  await Promise.all(Object.entries(checks).map(async ([key, check]) => {
    results[key] = await check().catch((e) => critical(`Check failed: ${String(e.message).split("\n")[0].slice(0, 200)}`));
  }));

  const before = new Map((await prisma.infraCheck.findMany()).map((c) => [c.key, c]));
  const changed = [];
  const oldTimeline = before.get("database")?.data?.timeline;
  if (oldTimeline && state.timeline && oldTimeline !== state.timeline) {
    const message = "A standby database was promoted to primary (failover)";
    await addEvent({ type: "database_failover", severity: "critical", message });
    changed.push(message);
  }
  for (const [key, r] of Object.entries(results)) {
    const old = before.get(key);
    const same = old?.status === r.status;
    const row = { status: r.status, detail: r.detail, data: r.data ? JSON.parse(JSON.stringify(r.data)) : {}, checkedAt: now, ...(same ? {} : { changedAt: now }) };
    await prisma.infraCheck.upsert({ where: { key }, create: { key, changedAt: now, ...row }, update: row });
    const bad = r.status === "critical" || r.status === "warning";
    const wasBad = old && (old.status === "critical" || old.status === "warning");
    if (same || (!bad && !wasBad)) continue;
    const message = `${LABEL[key]}: ${r.detail}`;
    await addEvent({ type: `check_${key}`, severity: bad ? r.status : "info", message });
    changed.push(message);
  }
  if (changed.length) await notify(`ExecUI infrastructure: ${changed[0].slice(0, 120)}`, changed);
  await prisma.infraEvent.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 180 * 24 * HOUR) } } });
  await prisma.serverInstance.deleteMany({ where: { lastSeenAt: { lt: new Date(now.getTime() - 24 * HOUR) } } });
  return results;
});

/** This copy reporting that it is alive. */
export function reportIn(status = isDraining() ? "draining" : "serving") {
  const row = { region: REGION, release: RELEASE, status, startedAt: STARTED_AT, lastSeenAt: new Date() };
  return runUnscoped(async () => prisma.serverInstance.upsert({ where: { id: INSTANCE_ID }, create: { id: INSTANCE_ID, ...row }, update: row }));
}
