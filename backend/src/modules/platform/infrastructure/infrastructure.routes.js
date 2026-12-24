/**
 * Infrastructure status and controls, for SUL TECH's own staff.
 *
 * Seeing it needs a staff account with a proven email address. Doing anything
 * also needs two-factor sign-in to be on, and every action is recorded. A
 * customer's administrator is not staff: they get "Not found", the same as for
 * an address that doesn't exist.
 */
import express from "express";
import prisma from "../../../config/database.js";
import { NotFoundError, sendError, ApiError } from "../../../lib/errors.js";
import { INSTANCE_ID } from "../../../lib/instance.js";
import { runLeased } from "../../../lib/jobs.js";
import { jobFailed } from "../../../lib/analytics.js";
import { isStaff } from "../../../lib/staff.js";
import { runUnscoped } from "../../../lib/tenantContext.js";
import { rateLimit } from "../../../middleware/ratelimit.middleware.js";
import { addEvent, runChecks } from "./checks.js";
import { backupsConfigured, runBackup, verifyBackup } from "./backups.js";

const router = express.Router();

export async function requireOperator(req, res, next) {
  try {
    const user = await runUnscoped(async () => prisma.user.findUnique({
      where: { id: req.user.userId }, select: { email: true, emailVerifiedAt: true, mfaEnabled: true, isActive: true, role: { select: { name: true } } },
    }));
    const proven = user?.role?.name === "system_admin" || user?.emailVerifiedAt;
    if (!user?.isActive || !proven || !isStaff(user)) throw new NotFoundError();
    if (req.method !== "GET" && !user.mfaEnabled) throw new ApiError("Turn on two-factor sign-in in Account → Security before using these controls.", 403);
    req.operator = { canAct: user.mfaEnabled };
    return next();
  } catch (e) { return sendError(res, e); }
}
router.use(requireOperator);

const handle = (fn) => async (req, res) => {
  try { res.json(await runUnscoped(() => fn(req))); } catch (e) { sendError(res, e); }
};

router.get("/", handle(async (req) => {
  const [checks, copies, jobs, backups, events] = await Promise.all([
    prisma.infraCheck.findMany({ orderBy: { key: "asc" } }),
    prisma.serverInstance.findMany({ where: { lastSeenAt: { gte: new Date(Date.now() - 3_600_000) } }, orderBy: { startedAt: "desc" }, take: 20 }),
    prisma.jobLease.findMany({ orderBy: { name: "asc" } }),
    prisma.backupRun.findMany({ orderBy: { startedAt: "desc" }, take: 15, omit: { tableCounts: true, objectKey: true, sha256: true } }),
    prisma.infraEvent.findMany({ orderBy: { createdAt: "desc" }, take: 50, omit: { userId: true } }),
  ]);
  return {
    checks, jobs, backups, events, canAct: req.operator.canAct,
    copies: copies.map((c) => ({ ...c, thisOne: c.id === INSTANCE_ID, alive: Date.now() - c.lastSeenAt.getTime() < 60_000 })),
    backupsMissing: backupsConfigured().missing,
    restoreTest: !!process.env.RESTORE_TEST_DATABASE_URL,
    alertsTo: (process.env.INFRA_ALERT_EMAILS ?? "").split(",").filter((s) => s.trim()).length,
  };
}));

const ACTIONS = {
  check: { label: "Ran the infrastructure checks", job: "infrastructure_checks", run: () => runChecks(), wait: true },
  backup: { label: "Started a backup", job: "backup_now", run: runBackup },
  "verify-backup": { label: "Started a restore test of the latest backup", job: "backup_verify_now", run: () => verifyBackup() },
};

router.post("/actions/:action", rateLimit({ windowMs: 60_000, max: 6 }), handle(async (req) => {
  const action = Object.hasOwn(ACTIONS, req.params.action) ? ACTIONS[req.params.action] : null;
  if (!action) throw new NotFoundError();
  if (!action.wait) {
    if (req.body?.confirm !== true) throw new ApiError("Confirm this action first", 400);
    const { ok, missing } = backupsConfigured();
    if (!ok) throw new ApiError(`Backups aren't set up yet. Missing: ${missing.join(", ")}.`, 409);
  }
  await addEvent({ type: `action_${req.params.action}`, message: action.label, userId: req.user.userId });
  await prisma.auditLog.create({ data: { tenantId: req.user.tenantId, userId: req.user.userId, action: `infrastructure.${req.params.action}`, resource: "infrastructure", detail: action.label } });
  if (action.wait) { await action.run(); return { done: true }; }
  // These can outlast a request. The page shows the result when it is there.
  runLeased(action.job, action.run).catch(jobFailed(action.job));
  return { started: true };
}));

export default router;
