import "./load-env.js";
import { execFile, execSync } from "child_process";
import { promisify } from "node:util";
import app from "./app.js";
import prisma from "./config/database.js";
import { closeCache } from "./lib/cache.js";
import { log } from "./lib/logger.js";
import { shutdownAnalytics } from "./lib/analytics.js";
import { posthogLog, shutdownPostHogLogs } from "./lib/posthogLogs.js";
import { startReportScheduler, stopReportScheduler } from "./modules/analytics/reports.schedule.js";
import { startWorkflowEngine, stopWorkflowEngine } from "./modules/workflows/workflows.engine.js";
import { startRetentionScheduler, stopRetentionScheduler } from "./modules/governance/governance.scheduler.js";
import { startClmScheduler, stopClmScheduler } from "./modules/documents/contracts.scheduler.js";
import { startHrScheduler, stopHrScheduler } from "./modules/hr/hr.scheduler.js";
import { startHelpdeskScheduler, stopHelpdeskScheduler } from "./modules/helpdesk/helpdesk.scheduler.js";
import { startTenantScheduler, stopTenantScheduler } from "./modules/tenants/tenants.scheduler.js";
import { startConnectionScheduler, stopConnectionScheduler } from "./modules/connections/connections.scheduler.js";
import { startServiceWatch, stopServiceWatch } from "./modules/network/network.watch.js";
import { startNetworkScheduler, stopNetworkScheduler } from "./modules/network/network.scheduler.js";
import { startEmailWorker, stopEmailWorker } from "./modules/marketing/email/worker.js";
import { startJourneyWorker, stopJourneyWorker } from "./modules/marketing/journeys/engine.js";
import { startSocialWorker, stopSocialWorker } from "./modules/marketing/social/worker.js";
import { startPlatformScheduler, stopPlatformScheduler } from "./modules/platform/platform.scheduler.js";
import { startInfrastructureMonitor, stopInfrastructureMonitor } from "./modules/platform/infrastructure/monitor.js";
import { reportIn } from "./modules/platform/infrastructure/checks.js";
import { flushAllAlertEmails } from "./modules/network/network.announce.js";
import { jobsFinished } from "./lib/jobs.js";
import { isDraining, setSchemaReady, startDraining } from "./lib/instance.js";
import { closeRedis, redis } from "./lib/redis.js";
import { closeStreams, startLiveEvents } from "./lib/sse.js";
import { startExecAiWorker, stopExecAiWorker } from "./modules/execai/worker.js";
const PORT = process.env.PORT || 5555;

// ── Apply pending migrations on boot ──────────────────────────────────────────
// Keeps the database schema in lockstep with the code on every start, so a
// pulled commit can never run against a drifted database. Several copies may
// start together: PostgreSQL lets one migrate while the others wait.
//
// If it fails we boot anyway and keep trying. In production this copy reports
// "not ready" until it succeeds, so a deployment whose migration fails is never
// given traffic and the previous release stays up.
async function applyMigrations() {
  try {
    await promisify(execFile)("npx", ["prisma", "migrate", "deploy"], { timeout: 60_000, env: process.env });
    setSchemaReady(true);
    log.info("migrations_applied");
  } catch (err) {
    if (process.env.NODE_ENV === "production") {
      setSchemaReady(false);
      setTimeout(() => { if (!isDraining()) applyMigrations(); }, 15_000).unref();
    }
    log.warn("migrations_skipped", {
      hint: "run `npx prisma migrate deploy` manually",
      error: String(err.stderr || err.message).slice(0, 300),
    });
  }
}

// ── Keep the server alive ─────────────────────────────────────────────────────
// A single bad request or stray rejection must never take the whole API down.
// Log loudly, but stay up so every other route keeps serving.
process.on("uncaughtException", (err) => {
  console.error("⚠️  Uncaught exception (server staying up):", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("⚠️  Unhandled promise rejection (server staying up):", reason);
});

// ── Ensure PostgreSQL is running before accepting traffic ─────────────────────
async function ensureDatabase(attempt = 1) {
  try {
    await prisma.$connect();
    console.log("✅ Database connected");
    posthogLog("info", "database_connection_established", { component: "postgres" });
  } catch (err) {
    if (attempt <= 2) {
      // Try to start PostgreSQL, then retry
      try {
        console.warn(`⚠️  DB not reachable (attempt ${attempt}). Starting PostgreSQL...`);
        execSync("pg_ctlcluster 16 main start", { stdio: "ignore" });
      } catch {
        // Already running or no pg_ctlcluster — ignore
      }
      setTimeout(() => ensureDatabase(attempt + 1), 3000);
    } else {
      // Keep retrying every 5 s in case DB comes up later
      console.error("❌ Database still not ready — will retry every 5 s");
      setTimeout(() => ensureDatabase(attempt + 1), 5000);
    }
  }
}

await applyMigrations();

const server = app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  posthogLog("info", "api_listening", { transport: "http" });
});

ensureDatabase();

// Deliver scheduled report exports on their cadence.
startReportScheduler();

// Run automation rules when records change.
startWorkflowEngine();

// Apply data-retention policies daily.
startRetentionScheduler();

// Contract renewal reminders + signature-envelope expiry, daily.
startClmScheduler();

// Leave-year rollover, plus the leave/payroll approval hooks.
startHrScheduler();

// Expire portal sign-in links and dead customer sessions.
startHelpdeskScheduler();

// Carry out organization deletions whose grace window has elapsed.
startTenantScheduler();

// Sync connected Google / Microsoft mailboxes and calendars.
startConnectionScheduler();

// Monitoring-tool import, collector health, metric retention.
startNetworkScheduler();
startServiceWatch();

// Marketing email: start scheduled campaigns and send queued messages.
startEmailWorker();
startJourneyWorker();
startSocialWorker();

// ExecAI: expire stale approvals, run approved operations a restart interrupted.
startExecAiWorker();

// SUL TECH's own daily jobs: general totals, newsletter sync, old secrets.
startPlatformScheduler();

// Report this copy as running, check the infrastructure, and back up daily.
startInfrastructureMonitor();

// Connect to Redis now, so the first sign-in is already counted across copies.
redis();
startLiveEvents();

// ── Shutting down ─────────────────────────────────────────────────────────────
// Say "not ready" and take no new jobs. Keep accepting requests for LINGER_SECONDS,
// because a load balancer goes on sending until it notices. Then finish the
// requests and jobs in progress, and leave. DRAIN_SECONDS must be shorter than the host's own patience
// (Railway: RAILWAY_DEPLOYMENT_DRAINING_SECONDS), or it ends us mid-request.
const LINGER_MS = Number(process.env.LINGER_SECONDS ?? 4) * 1000;
const DRAIN_MS = (Number(process.env.DRAIN_SECONDS) || 20) * 1000;
function requestsFinished() {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { server.closeAllConnections(); resolve(); }, DRAIN_MS);
    server.close(() => { clearTimeout(timer); resolve(); });
    server.closeIdleConnections();
  });
}
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, async () => {
    if (isDraining()) return;
    startDraining();
    log.info("shutting_down", { signal: sig });
    stopInfrastructureMonitor();
    stopReportScheduler();
    stopWorkflowEngine();
    stopRetentionScheduler();
    stopClmScheduler();
    stopHrScheduler();
    stopHelpdeskScheduler();
    stopConnectionScheduler();
    stopNetworkScheduler(); stopServiceWatch();
    stopEmailWorker();
    stopJourneyWorker();
    stopSocialWorker();
    stopExecAiWorker();
    stopPlatformScheduler();
    stopTenantScheduler();
    if (sig === "SIGTERM") await new Promise((r) => { setTimeout(r, LINGER_MS); });
    closeStreams();
    await Promise.all([requestsFinished(), jobsFinished(DRAIN_MS), flushAllAlertEmails().catch(() => {}), reportIn("stopped").catch(() => {})]);
    closeRedis();
    await closeCache();
    await shutdownAnalytics();
    await shutdownPostHogLogs();
    process.exit(0);
  });
}
