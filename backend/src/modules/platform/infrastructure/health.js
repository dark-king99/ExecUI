/**
 * Health addresses, under both /health and /api/health.
 *
 *   /live         the process answers. Never looks at the database, so a
 *                 database outage doesn't make the host restart healthy servers.
 *   / and /ready  this copy can serve: it isn't shutting down, the database
 *                 schema is up to date, and the database answers. For deployments
 *                 and load balancers.
 *   /database     as above, and the database accepts changes.
 *   /replication  standby status. Needs HEALTH_TOKEN as a bearer token;
 *                 otherwise it doesn't exist.
 *
 * Public answers say only up or down. Reasons go to the log.
 */
import crypto from "node:crypto";
import express from "express";
import prisma from "../../../config/database.js";
import { cacheStatus } from "../../../lib/cache.js";
import { isDraining, schemaReady } from "../../../lib/instance.js";
import { log } from "../../../lib/logger.js";
import { databaseState, judgeReplication } from "./checks.js";

const LIMIT_MS = 2000;
const quickly = (promise) => {
  let timer;
  return Promise.race([promise, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timed out")), LIMIT_MS); })]).finally(() => clearTimeout(timer));
};
const uptimeSec = () => Math.round(process.uptime());
const failed = (check) => (err) => { log.warn("health_check_failed", { check, error: err.message }); return null; };

const router = express.Router();
router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });

router.get("/live", (_req, res) => res.json({ status: "ok", uptimeSec: uptimeSec() }));

router.get(["/", "/ready"], async (_req, res) => {
  if (isDraining()) return res.status(503).json({ status: "stopping" });
  if (!schemaReady()) return res.status(503).json({ status: "starting" });
  const started = Date.now();
  const up = await quickly(prisma.$queryRaw`SELECT 1`).catch(failed("ready"));
  if (!up) return res.status(503).json({ status: "degraded", db: "down", uptimeSec: uptimeSec() });
  return res.json({ status: "ok", db: "up", dbMs: Date.now() - started, cache: cacheStatus(), uptimeSec: uptimeSec() });
});

router.get("/database", async (_req, res) => {
  const rows = await quickly(prisma.$queryRaw`SELECT pg_is_in_recovery() AS standby`).catch(failed("database"));
  const ok = rows?.[0]?.standby === false;
  res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "down" });
});

const digest = (s) => crypto.createHash("sha256").update(s).digest();
const allowed = (req) => {
  const token = process.env.HEALTH_TOKEN?.trim();
  return !!token && crypto.timingSafeEqual(digest(req.headers.authorization ?? ""), digest(`Bearer ${token}`));
};
router.get("/replication", async (req, res) => {
  if (!allowed(req)) return res.status(404).json({ message: "Not found" });
  const state = await quickly(databaseState()).catch(failed("replication"));
  if (!state) return res.status(503).json({ status: "down" });
  const { status, detail, data } = judgeReplication(state);
  return res.status(status === "critical" ? 503 : 200).json({ status, detail, ...data });
});

export default router;
