import express from "express";
import emailRoutes from "./email/email.routes.js";
import journeyRoutes from "./journeys/journeys.routes.js";
import streamRoutes from "./streams/streams.routes.js";
import contentRoutes from "./content/content.routes.js";
import socialRoutes from "./social/social.routes.js";
import webRoutes from "./web/web.routes.js";
import { authenticate as auth } from "../../middleware/auth.middleware.js";
import * as c from "./marketing.controller.js";

const router = express.Router();

// Email Studio engine, consent and audiences (see email/email.routes.js).
router.use("/", emailRoutes);
// Journey Builder and Automation Studio (see journeys/journeys.routes.js).
router.use("/journeys", journeyRoutes);
// Data Streams, Content Studio, social and web campaigns.
router.use("/streams", streamRoutes);
router.use("/content", contentRoutes);
router.use("/social", socialRoutes);
router.use("/personalization", webRoutes);

// ── Dashboard ─────────────────────────────────────────────────────────────────
router.get("/dashboard/profile",           auth, c.getDashboardProfile);
router.get("/dashboard/overview",          auth, c.getDashboardOverview);
router.get("/dashboard/service-stats",     auth, c.getDashboardServiceStats);
router.get("/dashboard/todos",             auth, c.listDashboardTodos);
router.post("/dashboard/todos",            auth, c.createDashboardTodo);
router.patch("/dashboard/todos/:id",       auth, c.updateDashboardTodo);
router.delete("/dashboard/todos/:id",      auth, c.deleteDashboardTodo);
router.get("/dashboard/schedule",          auth, c.listDashboardSchedule);
router.post("/dashboard/schedule",         auth, c.createDashboardScheduleEvent);
router.delete("/dashboard/schedule/:id",   auth, c.deleteDashboardScheduleEvent);
router.get("/dashboard/activities",        auth, c.listDashboardActivities);
router.post("/dashboard/activities",       auth, c.logDashboardActivity);

// ── Campaigns (run elsewhere; email ones live under /email) ───────────────────
router.get("/campaigns/summary",  auth, c.getCampaignSummary);
router.get("/campaigns",          auth, c.listCampaigns);
router.get("/campaigns/:id",      auth, c.getCampaign);
router.post("/campaigns",         auth, c.createCampaign);
router.put("/campaigns/:id",      auth, c.updateCampaign);
router.delete("/campaigns/:id",   auth, c.deleteCampaign);

// ── Numbers ───────────────────────────────────────────────────────────────────
router.get("/attribution/summary",           auth, c.getAttributionSummary);
router.get("/attribution/models",            auth, c.getAttributionModels);
router.get("/attribution/ltv-cac",           auth, c.getAttributionLtvCac);
router.get("/analytics/summary",             auth, c.getMarketingAnalyticsSummary);
router.get("/analytics/trend",               auth, c.getMarketingAnalyticsTrend);
router.get("/analytics/channel-performance", auth, c.getMarketingChannelPerf);
router.get("/commerce/orders",               auth, c.listOrders);
router.get("/commerce/metrics",              auth, c.getCommerceMetrics);
router.get("/commerce/audiences",            auth, c.listCommerceAudiences);

// ── Experiments ───────────────────────────────────────────────────────────────
router.get("/experiments",              auth, c.listExperiments);
router.get("/experiments/:id",          auth, c.getExperiment);
router.post("/experiments",             auth, c.createExperiment);
router.put("/experiments/:id",          auth, c.updateExperiment);
router.delete("/experiments/:id",       auth, c.deleteExperiment);
router.post("/experiments/:id/start",   auth, c.startExperiment);
router.post("/experiments/:id/pause",   auth, c.pauseExperiment);
router.post("/experiments/:id/finish",  auth, c.finishExperiment);

// ── People ────────────────────────────────────────────────────────────────────
router.get("/people",           auth, c.listPeople);
router.get("/people/signals",   auth, c.getSignals);
router.get("/profiles/search",  auth, c.searchProfiles);
router.get("/profiles/:id",     auth, c.getProfile);
router.get("/cdp/metrics",      auth, c.getCdpMetrics);

// ── Writing ───────────────────────────────────────────────────────────────────
router.post("/ai/generate", auth, c.generateAi);

export default router;
