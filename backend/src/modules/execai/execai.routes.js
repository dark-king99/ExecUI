/**
 * ExecAI governance API — mounted at /api/execai.
 *
 *   GET  /actions                 what ExecAI can do for ME, and how each is gated
 *   GET  /executions              the execution ledger (admins: everyone's; others: their own)
 *   GET  /policy                  the organization's ExecAI policy        (admin)
 *   PUT  /policy                  change it                               (admin)
 *   POST /policy/suspend|resume   the kill switch for ExecAI changes      (admin)
 *
 * The policy endpoints are reachable by a person only. ExecAI has no action
 * that calls them (execai_change_policy is prohibited in the registry).
 */
import express from "express";
import prisma from "../../config/database.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { attachAccess } from "../../middleware/access.middleware.js";
import { requireRole } from "../../middleware/role.middleware.js";
import { sendError } from "../../lib/errors.js";
import { ACTIONS, PROHIBITED, RISK_LABEL, canPerform, isAdminRole } from "../assistant/assistant.actions.js";
import { approvalRequirement, classifyRisk } from "./approvalPolicy.js";
import { loadPermissions } from "./permissions.js";
import { MODULES, getPolicy, platformWritesDisabled, setSuspended, updatePolicy } from "./policy.service.js";

const router = express.Router();
const admin = [authenticate, requireRole("enterprise_admin")];
const handle = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (err) { sendError(res, err); }
};

router.get("/actions", authenticate, attachAccess, handle(async (req) => {
  const { tenantId, userId, role } = req.user;
  const permissions = isAdminRole(role) ? new Set() : await loadPermissions(userId);
  const policy = await getPolicy(tenantId);
  const ctx = { tenantId, userId, role, access: req.access, permissions };
  const actions = Object.entries(ACTIONS).map(([id, a]) => {
    const allowed = canPerform(a, ctx) && !policy.disabledModules.includes(a.section);
    // The registry's base risk; specific requests can rate higher (bulk size, role).
    const risk = classifyRisk({ ...a, riskFor: undefined }, ctx, {}, null, policy);
    const req2 = approvalRequirement(a, risk, policy, id);
    return {
      id, module: a.section, title: a.title, description: a.description, effect: a.effect,
      required: Object.entries(a.input).filter(([, s]) => s.required).map(([k]) => k),
      optional: Object.entries(a.input).filter(([, s]) => !s.required).map(([k]) => k),
      permission: a.permission ?? null, elevated: a.elevated ?? null, adminOnly: !!a.adminOnly,
      risk, riskLabel: RISK_LABEL[risk],
      approval: req2.blocked ? "blocked" : req2.required ? "required" : a.riskFor ? "depends" : "none",
      external: !!a.external,
      allowed,
    };
  });
  return {
    writesSuspended: policy.writesSuspended || platformWritesDisabled(),
    actions,
    prohibited: Object.entries(PROHIBITED).map(([id, reason]) => ({ id, reason })),
  };
}));

router.get("/executions", authenticate, handle(async (req) => {
  const { tenantId, userId, role } = req.user;
  const where = { tenantId };
  if (!isAdminRole(role) || req.query.mine === "true") where.userId = userId;
  if (req.query.status) where.status = String(req.query.status);
  if (req.query.actionId) where.actionId = String(req.query.actionId);
  const rows = await prisma.execAiExecution.findMany({
    where, orderBy: { createdAt: "desc" }, take: Math.min(200, Math.max(1, Number(req.query.limit) || 50)),
  });
  const people = await prisma.user.findMany({
    where: { tenantId, id: { in: [...new Set(rows.flatMap((r) => [r.userId, ...r.approverIds]))] } },
    select: { id: true, firstName: true, lastName: true },
  });
  const name = new Map(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]));
  return rows.map(({ paramsHash: _h, idempotencyKey: _k, ...r }) => ({
    ...r, riskLabel: RISK_LABEL[r.riskLevel] ?? null,
    userName: name.get(r.userId) ?? null, approverNames: r.approverIds.map((i) => name.get(i) ?? null).filter(Boolean),
  }));
}));

router.get("/policy", ...admin, handle(async (req) => {
  const policy = await getPolicy(req.user.tenantId);
  const members = await prisma.user.findMany({
    where: { tenantId: req.user.tenantId, isActive: true }, select: { id: true, firstName: true, lastName: true, email: true },
    orderBy: { firstName: "asc" }, take: 500,
  });
  return {
    policy, platformWritesDisabled: platformWritesDisabled(), modules: MODULES, members,
    actions: Object.entries(ACTIONS).map(([id, a]) => ({ id, title: a.title, module: a.section, risk: a.risk, riskLabel: RISK_LABEL[a.risk] })),
  };
}));

router.put("/policy", ...admin, handle((req) => updatePolicy(req.user.tenantId, req.user.userId, req.body || {})));
router.post("/policy/suspend", ...admin, handle((req) => setSuspended(req.user.tenantId, req.user.userId, true, req.body?.reason)));
router.post("/policy/resume", ...admin, handle((req) => setSuspended(req.user.tenantId, req.user.userId, false)));

export default router;
