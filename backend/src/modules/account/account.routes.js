import express from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireRole } from "../../middleware/role.middleware.js";
import { uploadImage } from "../../middleware/upload.middleware.js";
import { validate } from "../../middleware/validate.middleware.js";
import { rateLimit } from "../../middleware/ratelimit.middleware.js";
import {
  changePasswordSchema, selectPlanSchema, inviteSchema,
  refundRequestSchema, refundRequestUpdateSchema,
} from "../auth/auth.schema.js";
import * as c from "./account.controller.js";
import { inviteUser, updateUser, deleteUser } from "../users/users.controller.js";

const router = express.Router();
const auth = authenticate;

// ── Profile ───────────────────────────────────────────────────────────────
router.get("/profile",              auth, c.getProfile);
router.put("/profile",              auth, c.updateProfile);
router.post("/profile/avatar",      auth, ...uploadImage, c.uploadAvatar);
router.delete("/profile/avatar",    auth, c.removeAvatar);

// ── Security ──────────────────────────────────────────────────────────────
router.get("/security",                     auth, c.getSecurity);
router.post("/security/password",           auth, rateLimit({ windowMs: 60_000, max: 5 }), validate(changePasswordSchema), c.changePassword);
router.post("/security/mfa/enable",         auth, c.enableMfa);
router.post("/security/mfa/disable",        auth, rateLimit({ windowMs: 60_000, max: 5 }), c.disableMfa);
router.post("/security/mfa/verify",         auth, rateLimit({ windowMs: 60_000, max: 5 }), c.verifyMfa);
router.post("/security/mfa/recovery-codes", auth, rateLimit({ windowMs: 60_000, max: 5 }), c.newRecoveryCodes);
router.get("/security/sessions",            auth, c.listSessions);
router.delete("/security/sessions/:id",     auth, c.revokeSession);

// ── Notifications ─────────────────────────────────────────────────────────
router.get("/notifications/preferences",    auth, c.getNotificationPreferences);
router.put("/notifications/preferences",    auth, c.updateNotificationPreferences);

// ── Team ──────────────────────────────────────────────────────────────────
// Mutations reuse the real users-module handlers (invite email, audit log,
// employee-ID provisioning) and are admin-only.
const adminOnly = requireRole("enterprise_admin", "system_admin");
router.get("/team/members",          auth, c.listTeamMembers);
router.post("/team/invite",          auth, adminOnly, validate(inviteSchema), inviteUser);
router.put("/team/members/:id",      auth, adminOnly, updateUser);
router.delete("/team/members/:id",   auth, adminOnly, deleteUser);
router.get("/team/roles",            auth, c.listRoles);

// ── Roles & permissions (admin only) ─────────────────────────────────────
// Granting is server-enforced here, not just hidden in the UI: an employee who
// called these directly gets 403 from adminOnly.
router.get("/team/access",                              auth, adminOnly, c.getTeamAccess);
router.post("/team/access/roles",                       auth, adminOnly, c.createAccessRole);
router.put("/team/access/roles/:roleId/permissions/:key",    auth, adminOnly, c.grantPermission);
router.delete("/team/access/roles/:roleId/permissions/:key", auth, adminOnly, c.revokePermission);
router.put("/team/access/members/:userId/role",         auth, adminOnly, c.assignMemberRole);

// ── Billing ───────────────────────────────────────────────────────────────
router.get("/billing",                   auth, c.getBilling);
router.get("/billing/plans",             auth, c.getPlans);
// Selecting/changing the org plan is an admin action (it caps everyone's access).
router.post("/billing/select",           auth, requireRole("enterprise_admin", "system_admin"), validate(selectPlanSchema), c.selectPlan);
router.get("/billing/invoices",          auth, c.getInvoices);
router.get("/billing/invoices/:id/pdf",  auth, c.getInvoicePdf);
router.get("/billing/refund-requests",   auth, adminOnly, c.getRefundCenter);
router.post("/billing/refund-requests",  auth, adminOnly, rateLimit({ windowMs: 60 * 60_000, max: 3 }), validate(refundRequestSchema), c.submitRefundRequest);
router.patch("/billing/refund-requests/:id", auth, requireRole("system_admin"), validate(refundRequestUpdateSchema), c.updateRefundRequest);
// Offline billing. Listing is admin; confirming a payment is the PLATFORM
// taking money, so it is restricted to system_admin.
router.post("/billing/portal",           auth, c.createPortalSession);
router.post("/billing/cancel",          auth, adminOnly, c.cancelSubscription);
router.post("/billing/pause",           auth, adminOnly, c.pauseSubscription);
router.get("/billing/admin-metrics",    auth, requireRole("system_admin"), c.getAdminRevenueMetrics);
// NOTE: the payment webhook (POST /api/account/billing/webhook) is registered
// directly in app.js with a raw body parser, ahead of express.json(), because
// signature verification needs the unparsed request body.

// ── Audit logs ────────────────────────────────────────────────────────────
// Everyone's actions and addresses, so administrators only.
router.get("/audit-logs",        auth, adminOnly, c.listAuditLogs);
router.get("/audit-logs/export", auth, adminOnly, rateLimit({ windowMs: 60_000, max: 5 }), c.exportAuditLogs);

export default router;
