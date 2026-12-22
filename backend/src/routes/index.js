import express from "express";

import authRoutes       from "../modules/auth/auth.routes.js";
import userRoutes       from "../modules/users/users.routes.js";
import roleRoutes       from "../modules/role/role.routes.js";
import crmRoutes        from "../modules/crm/crm.routes.js";
import contactRoutes    from "../modules/crm/contact.routes.js";
import marketingRoutes  from "../modules/marketing/marketing.routes.js";
import networkRoutes    from "../modules/network/network.routes.js";
import accountRoutes    from "../modules/account/account.routes.js";
import assistantRoutes  from "../modules/assistant/assistant.routes.js";
import servicesRoutes   from "../modules/services/services.routes.js";
import overviewRoutes   from "../modules/overview/overview.routes.js";
import integrationRoutes from "../modules/integrations/integrations.routes.js";
import connectionRoutes, { callbackRouter as connectionCallback } from "../modules/connections/connections.routes.js";
import attachmentRoutes  from "../modules/attachments/attachments.routes.js";
import messagingRoutes  from "../modules/messaging/messaging.routes.js";
import notificationRoutes from "../modules/notifications/notifications.routes.js";
import emailRoutes      from "../modules/email/email.routes.js";
import rewardsRoutes    from "../modules/rewards/rewards.routes.js";
import reportsRoutes    from "../modules/analytics/reports.routes.js";
import workflowRoutes   from "../modules/workflows/workflows.routes.js";
import approvalRoutes   from "../modules/approvals/approvals.routes.js";
import execAiRoutes     from "../modules/execai/execai.routes.js";
import governanceRoutes from "../modules/governance/governance.routes.js";
import documentRoutes, { contractRouter } from "../modules/documents/documents.routes.js";
import signRoutes      from "../modules/documents/sign.routes.js";
import hrRoutes, { payrollRouter } from "../modules/hr/hr.routes.js";
import searchRoutes   from "../modules/search/search.routes.js";
import helpdeskRoutes from "../modules/helpdesk/helpdesk.routes.js";
import tenantRoutes from "../modules/tenants/tenants.routes.js";
import infrastructureRoutes from "../modules/platform/infrastructure/infrastructure.routes.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { requireModule, requireTrialAccess } from "../middleware/access.middleware.js";
import { cacheableRoute, responseCache } from "../lib/cache.js";
import { rewardTracking } from "../middleware/rewardTracking.middleware.js";

const router = express.Router();

router.get("/health", (_req, res) => res.json({ status: "ok" }));

// ── Public signing portal ───────────────────────────────────────────────────
// Mounted before authentication and before reward tracking: the people using it
// are counterparties with no account, authenticated by their signing token
// alone (see sign.routes.js).
router.use("/sign", signRoutes);

// The Google / Microsoft OAuth redirect lands here with no session; it is
// authenticated by its single-use state record instead.
router.use("/connections", connectionCallback);

// Turn successful workspace mutations into reward points (best-effort, on
// response finish — see the middleware). Must run before the route handlers so
// it can observe their outcome.
router.use(rewardTracking);

router.use("/auth",       authRoutes);
router.use(
  (req, res, next) => req.path === "/notifications/stream"
    ? next()
    : authenticate(req, res, next),
  requireTrialAccess,
  // Repeated reads are answered from the cache until their data changes.
  responseCache(cacheableRoute),
);
router.use("/platform/infrastructure", infrastructureRoutes); // SUL TECH staff only
router.use("/users",      userRoutes);
router.use("/roles",      roleRoutes);
router.use("/overview",   overviewRoutes);
router.use("/messaging",  messagingRoutes);
router.use("/notifications", notificationRoutes);
router.use("/email",      emailRoutes);
// Outbound integration secret store (ExecUI -> external services), admin-managed.
router.use("/integrations", integrationRoutes);
// Connected Google / Microsoft accounts (the callback is mounted above).
router.use("/connections", connectionRoutes);
router.use("/attachments", attachmentRoutes);

// ── Department-gated core modules ───────────────────────────────────────────
// authenticate first so requireModule can read the caller's department.
router.use("/crm",        authenticate, requireModule("crm"),       contactRoutes);
router.use("/crm",        authenticate, requireModule("crm"),       crmRoutes);
router.use("/marketing",  authenticate, requireModule("marketing"), marketingRoutes);
router.use("/network",    authenticate, requireModule("network"),   networkRoutes);
router.use("/services",   authenticate, requireModule("services"),  servicesRoutes);

router.use("/account",    accountRoutes);
router.use("/assistant",  assistantRoutes);
router.use("/rewards",    rewardsRoutes);
// Reports are the Analytics module's builder, so they sit behind its gate.
router.use("/reports",    authenticate, requireModule("analytics"), reportsRoutes);
router.use("/workflows",  workflowRoutes);
router.use("/approvals",  approvalRoutes);
router.use("/execai",     execAiRoutes);
router.use("/governance", governanceRoutes);
router.use("/documents",  documentRoutes);
router.use("/contracts",  contractRouter);
router.use("/hr",         hrRoutes);
router.use("/payroll",    payrollRouter);
router.use("/search",     searchRoutes);
router.use("/helpdesk",   helpdeskRoutes);
// Organization-level settings (branding) and deleting the organization itself.
router.use("/organization", tenantRoutes);

export default router;
