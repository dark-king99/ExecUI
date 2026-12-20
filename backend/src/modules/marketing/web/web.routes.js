/** Web campaigns, mounted at /api/marketing/personalization. */
import express from "express";
import { authenticate } from "../../../middleware/auth.middleware.js";
import { requirePermission } from "../../../middleware/permission.middleware.js";
import { sendError } from "../../../lib/errors.js";
import * as svc from "./web.service.js";

const router = express.Router();
const tid = (req) => req.user.tenantId;
const handle = (fn) => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (e) { sendError(res, e); }
};
// The snippet's address is where this API answers, which is also where the app is.
const origin = (req) => (process.env.FRONTEND_URL || process.env.APP_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
const manage = requirePermission("marketing.campaign.create");

router.use(authenticate);
router.get("/", handle((req) => svc.list(tid(req))));
router.get("/metrics", handle((req) => svc.metrics(tid(req))));
router.get("/snippet", handle((req) => svc.snippet(tid(req), origin(req))));
router.post("/", manage, handle((req) => svc.create(tid(req), req.user.userId, req.body)));
router.put("/:id", manage, handle((req) => svc.update(tid(req), req.params.id, req.body)));
router.post("/:id/start", manage, handle((req) => svc.setStatus(tid(req), req.user.userId, req.params.id, "active")));
router.post("/:id/pause", manage, handle((req) => svc.setStatus(tid(req), req.user.userId, req.params.id, "paused")));
router.delete("/:id", manage, handle((req) => svc.remove(tid(req), req.params.id)));

export default router;
