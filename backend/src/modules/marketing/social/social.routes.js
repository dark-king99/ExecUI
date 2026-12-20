/** Social marketing, mounted at /api/marketing/social. */
import express from "express";
import { authenticate } from "../../../middleware/auth.middleware.js";
import { sendError } from "../../../lib/errors.js";
import * as svc from "./social.service.js";

const router = express.Router();
const tid = (req) => req.user.tenantId;
const handle = (fn) => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (err) { sendError(res, err); }
};
router.use(authenticate);

router.get("/platforms", handle(() => ({ platforms: svc.platforms() })));
router.get("/accounts", handle((req) => svc.listAccounts(tid(req))));
router.post("/accounts", handle((req) => svc.addAccount(tid(req), req.user.userId, req.body)));
router.patch("/accounts/:id", handle((req) => svc.updateAccount(tid(req), req.params.id, req.body)));
router.delete("/accounts/:id", handle((req) => svc.removeAccount(tid(req), req.params.id)));

router.get("/posts", handle((req) => svc.listPosts(tid(req), req.query)));
router.post("/posts", handle((req) => svc.createPost(tid(req), req.user, req.body)));
router.get("/posts/:id", handle((req) => svc.getPost(tid(req), req.params.id)));
router.patch("/posts/:id", handle((req) => svc.updatePost(tid(req), req.params.id, req.body)));
router.delete("/posts/:id", handle((req) => svc.deletePost(tid(req), req.params.id)));
router.post("/posts/:id/posted", handle((req) => svc.markPosted(tid(req), req.user, req.params.id, req.body)));
router.put("/posts/:id/metrics", handle((req) => svc.recordMetrics(tid(req), req.params.id, req.body)));

router.post("/improve", handle((req) => svc.improveCaption(tid(req), req.body)));
router.post("/hashtags", handle((req) => svc.suggestHashtags(tid(req), req.body)));
router.get("/analytics", handle((req) => svc.analytics(tid(req))));
router.get("/growth", handle((req) => svc.growth(tid(req))));

router.get("/engagements", handle((req) => svc.listEngagements(tid(req), req.query)));
router.post("/engagements", handle((req) => svc.addEngagement(tid(req), req.body)));
router.get("/engagements/stats", handle((req) => svc.engagementStats(tid(req))));
router.post("/engagements/:id/reply", handle((req) => svc.replyEngagement(tid(req), req.params.id, req.body?.text)));
router.post("/engagements/:id/archive", handle((req) => svc.setArchived(tid(req), req.params.id, true)));
router.post("/engagements/:id/restore", handle((req) => svc.setArchived(tid(req), req.params.id, false)));
router.post("/engagements/:id/draft", handle((req) => svc.draftReply(tid(req), req.params.id)));

export default router;
