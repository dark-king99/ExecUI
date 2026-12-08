/**
 * Approvals routes — mounted at /api/approvals.
 *
 * Available to every authenticated employee: approving is a normal part of the
 * job, not an admin function. Authorization is per-request (you must be an
 * approver on the current step), enforced in the service.
 */
import express from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import * as svc from "./approvals.service.js";
import { capture } from "../../lib/analytics.js";
import { sendError } from "../../lib/errors.js";

const router = express.Router();
const uid = (req) => req.user.userId;
const isAdmin = (req) => ["enterprise_admin", "system_admin"].includes(req.user.role);

const handle = (fn, status = 200) => async (req, res) => {
  try { res.status(status).json(await fn(req)); }
  catch (err) { sendError(res, err); }
};

const captureAction = (event, fn) => handle(async (req) => {
  const result = await fn(req);
  await capture(undefined, event, { area: "approvals" });
  return result;
});

router.get("/", authenticate, handle((req) =>
  svc.listRequests({
    status: req.query.status, mine: req.query.mine === "true", userId: uid(req), isAdmin: isAdmin(req), kind: req.query.kind,
    workflowId: req.query.workflowId, resource: req.query.resource, recordId: req.query.recordId,
    limit: req.query.limit,
  })));

router.get("/pending-count", authenticate, handle((req) => svc.pendingCountFor(uid(req)).then((count) => ({ count }))));

// Only the fields a person may set. ExecAI requests are raised by the engine,
// never by this route, so kind/actionId/params can't be posted here.
router.post("/", authenticate, handle((req) => {
  const { title, summary, resource, recordId, recordLabel, steps } = req.body || {};
  return svc.createRequest({ title, summary, resource, recordId, recordLabel, steps, tenantId: req.user.tenantId, requestedById: uid(req) });
}, 201));

router.get("/:id", authenticate, handle((req) => svc.getRequest(req.params.id, { userId: uid(req), isAdmin: isAdmin(req) })));
router.post("/:id/decide", authenticate, captureAction("approval_decided", (req) => svc.decide(uid(req), req.params.id, req.body || {})));
router.post("/:id/cancel", authenticate, handle((req) => svc.cancelRequest(uid(req), req.params.id, { isAdmin: isAdmin(req) })));

export default router;
