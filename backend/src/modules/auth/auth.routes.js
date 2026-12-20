import express from "express";
import { registerEnterprise, employeeSignup, verifyEnterpriseSignup, resendSignupCode } from "./auth.controller.js";
import { login } from "./login.controller.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { validate } from "../../middleware/validate.middleware.js";
import { authRateLimit, rateLimit } from "../../middleware/ratelimit.middleware.js";
import { loginSchema, enterpriseSignupSchema, employeeSignupSchema, signupVerifySchema, signupResendSchema, forgotPasswordSchema, resetPasswordSchema } from "./auth.schema.js";
import ssoRoutes from "../sso/sso.routes.js";
import prisma from "../../config/database.js";
import { claimIntro, createHandoff, redeemHandoff } from "./handoff.service.js";
import { sendError } from "../../lib/errors.js";
import { emailConfigured } from "../../lib/email.js";
import { log } from "../../lib/logger.js";
import { requestAccess, resetPassword, pruneResets } from "./recovery.service.js";

const router = express.Router();

// Enterprise Single Sign-On (OIDC + SAML). Public login endpoints plus the
// admin configuration API — see sso.routes.js.
router.use("/sso", ssoRoutes);

// Signups are rarer than logins — a small per-IP budget stops mass account
// creation without bothering a real admin onboarding a company.
const signupLimit = rateLimit({ windowMs: 60_000, max: 5 });

// Register a new enterprise, in two steps. Step 1 checks the address and emails
// a 6-digit code — nothing is created. Step 2 (verify) proves the address and
// creates the enterprise + admin. An enterprise can't exist without a verified email.
router.post("/register-enterprise", signupLimit, validate(enterpriseSignupSchema), registerEnterprise);
router.post("/signup", signupLimit, validate(enterpriseSignupSchema), registerEnterprise);
router.post("/signup/verify", rateLimit({ windowMs: 60_000, max: 10 }), validate(signupVerifySchema), verifyEnterpriseSignup);
router.post("/signup/resend", rateLimit({ windowMs: 60_000, max: 3 }), validate(signupResendSchema), resendSignupCode);

// Cross-domain hand-off (executiveui.com → app.executiveui.com): the signed-in
// site asks for a one-time code; the workspace domain trades it for a session.
router.post("/handoff", authenticate, async (req, res) => {
  try { res.json(await createHandoff({ userId: req.user.userId, tenantId: req.user.tenantId })); }
  catch (e) { sendError(res, e); }
});
router.post("/intro/claim", authenticate, async (req, res) => {
  try { res.json(await claimIntro(req.user.userId)); }
  catch (e) { sendError(res, e); }
});
router.post("/handoff/redeem", rateLimit({ windowMs: 60_000, max: 10 }), async (req, res) => {
  try { res.json(await redeemHandoff(req.body?.code, { ipAddress: req.ip, userAgent: req.get("user-agent") })); }
  catch (e) { sendError(res, e); }
});

// Employee completes signup ("join enterprise") against an admin-issued ID
router.post("/employee-signup", signupLimit, validate(employeeSignupSchema), employeeSignup);

// Login → returns { token, user }. Rate-limited per IP+email against
// brute-force; shape-validated so bad payloads get a clear 400.
router.post("/login", authRateLimit, validate(loginSchema), login);

// Forgot password (and employee ID). The answer is the same, and takes the same
// time, whether or not the address has an account: the work happens after it.
router.post("/forgot-password", rateLimit({ windowMs: 60_000, max: 5 }), validate(forgotPasswordSchema), (req, res) => {
  if (!emailConfigured() && process.env.NODE_ENV === "production") {
    return res.status(503).json({ message: "Email isn't set up on this server, so a reset link can't be sent. Ask your administrator for help." });
  }
  res.json({ ok: true });
  requestAccess(req.body.email, { ip: req.ip })
    .then(() => pruneResets())
    .catch((e) => log.error("password_reset_request_failed", { error: e.message }));
});
router.post("/reset-password", rateLimit({ windowMs: 60_000, max: 10 }), validate(resetPasswordSchema), async (req, res) => {
  try { res.json(await resetPassword(req.body, { ip: req.ip })); }
  catch (e) { sendError(res, e); }
});

// Sign out: the session ends here, so a copy of the token stops working too.
router.post("/logout", authenticate, async (req, res) => {
  try {
    if (req.user.sessionId) {
      await prisma.userSession.updateMany({
        where: { id: req.user.sessionId, userId: req.user.userId, isActive: true },
        data: { isActive: false, endedAt: new Date() },
      });
    }
    res.json({ message: "Signed out" });
  } catch (e) { sendError(res, e); }
});

// Return a fresh copy of the same token (extend session)
router.post("/refresh", authenticate, (req, res) => {
  const token = req.headers.authorization?.split(" ")[1] ?? "";
  res.json({ token });
});

// Return the authenticated user's profile
router.get("/me", authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      include: { role: true, tenant: true },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json({
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      employeeId: user.employeeId,
      status: user.status,
      department: user.department ?? null,
      jobTitle: user.jobTitle ?? null,
      tenantId: user.tenantId,
      enterprise: user.tenant.name,
      enterpriseCode: user.tenant.code,
      tenant: {
        id: user.tenant.id,
        name: user.tenant.name,
        slug: user.tenant.slug,
        code: user.tenant.code,
      },
      role: user.role?.name ?? null,
      avatarUrl: user.avatarUrl ?? null,
      plan: user.tenant?.plan ?? "executive",
      planSolutions: user.tenant?.planSolutions ?? [],
      trialEndsAt: user.tenant?.trialEndsAt ?? null,
    });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
