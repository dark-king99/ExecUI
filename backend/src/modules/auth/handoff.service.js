/**
 * Session hand-off between the marketing site and the workspace domain.
 *
 * Browsers keep storage per origin, so a session made on executiveui.com
 * (enterprise sign-up) doesn't exist on app.executiveui.com. The site asks for
 * a one-time code and sends the browser to the app with it; the app trades the
 * code for its own session. No token ever appears in a URL.
 *
 * A code is 32 random bytes, stored only as a SHA-256 hash, valid for 60
 * seconds and redeemable exactly once (claimed atomically).
 */
import crypto from "crypto";
import jwt from "jsonwebtoken";
import prisma from "../../config/database.js";
import { runUnscoped } from "../../lib/tenantContext.js";
import { isStaff } from "../../lib/staff.js";

const err = (message, status = 400) => Object.assign(new Error(message), { status });
export const HANDOFF_TTL_MS = 60_000;
const hash = (code) => crypto.createHash("sha256").update(String(code)).digest("hex");

/** Issue a code for the signed-in user. */
export async function createHandoff({ userId, tenantId }) {
  const code = crypto.randomBytes(32).toString("base64url");
  await runUnscoped(() => prisma.sessionHandoff.create({
    data: { codeHash: hash(code), userId, tenantId, expiresAt: new Date(Date.now() + HANDOFF_TTL_MS) },
  }));
  // Housekeeping: drop codes that expired a while ago.
  runUnscoped(() => prisma.sessionHandoff.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 3_600_000) } } })).catch(() => {});
  return { code, expiresInSeconds: HANDOFF_TTL_MS / 1000 };
}

/**
 * Should this person see the workspace intro? True once ever, and only for the
 * person who created the enterprise (claimed atomically, so two tabs can't both).
 */
export async function claimIntro(userId) {
  const { count } = await runUnscoped(() => prisma.user.updateMany({
    where: { id: userId, introPending: true },
    data: { introPending: false },
  }));
  return { show: count === 1 };
}

/** Trade a code for a fresh session on this domain. */
export async function redeemHandoff(code, meta = {}) {
  if (!code || String(code).length < 20) throw err("That sign-in link is incomplete. Sign in again.", 400);
  const codeHash = hash(code);
  const now = new Date();
  const claimed = await runUnscoped(() => prisma.sessionHandoff.updateMany({
    where: { codeHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  }));
  if (!claimed.count) throw err("That sign-in link has expired or was already used. Sign in again.", 410);
  const h = await runUnscoped(() => prisma.sessionHandoff.findUnique({ where: { codeHash } }));
  const user = await runUnscoped(() => prisma.user.findFirst({ where: { id: h.userId, tenantId: h.tenantId }, include: { role: true, tenant: true } }));
  if (!user || !user.isActive) throw err("This account can't sign in.", 403);

  const session = await runUnscoped(() => prisma.userSession.create({
    data: { userId: user.id, tenantId: user.tenantId, ipAddress: meta.ipAddress ?? null, userAgent: meta.userAgent ?? null, isActive: true },
  }));
  const token = jwt.sign(
    { userId: user.id, tenantId: user.tenantId, role: user.role.name, department: user.department ?? null, sessionId: session.id },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES || "1d" },
  );
  await runUnscoped(() => prisma.auditLog.create({
    data: { userId: user.id, tenantId: user.tenantId, action: "login", resource: "auth", detail: "Signed in to the workspace domain from the website", ipAddress: meta.ipAddress ?? null },
  })).catch(() => {});
  return {
    token,
    enterpriseCode: user.tenant?.code ?? null,
    user: {
      id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName,
      employeeId: user.employeeId, tenantId: user.tenantId,
      enterprise: user.tenant?.name ?? null, enterpriseCode: user.tenant?.code ?? null,
      role: user.role.name, staff: isStaff(user), department: user.department ?? null, avatarUrl: user.avatarUrl ?? null,
      plan: user.tenant?.plan ?? "executive", planSolutions: user.tenant?.planSolutions ?? [],
      trialEndsAt: user.tenant?.trialEndsAt ?? null,
    },
  };
}
