/**
 * Getting back in: forgotten password, forgotten employee ID, lost phone.
 *
 * Forgot password — the person gives their work email and we email a link that
 * lets them choose a new password, along with their employee ID (signing in
 * needs both). The page says the same thing whether or not the address has an
 * account, so it can't be used to find out who works where.
 *
 *   • the link works once, for 30 minutes; only a hash of it is stored
 *   • asking again cancels the earlier link, at most 3 an hour per person
 *   • the new password ends every existing session, and two-factor still applies
 *   • people who must use single sign-on, or haven't joined yet, get the right
 *     instructions instead of a link that couldn't work
 *
 * Lost phone — ten one-time recovery codes are issued when two-factor is turned
 * on; each replaces the authenticator code once. An administrator can also
 * reset a member's two-factor.
 */
import crypto from "crypto";
import bcrypt from "bcrypt";
import prisma from "../../config/database.js";
import { runUnscoped } from "../../lib/tenantContext.js";
import { sendEmail, emailConfigured } from "../../lib/email.js";
import { verifyTotp } from "../../lib/totp.js";
import { openText } from "../../lib/secrets.js";
import { log } from "../../lib/logger.js";
import { ApiError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { brandingFor, senderFor } from "../settings/settings.service.js";
import { isSsoEnforced } from "../sso/sso.service.js";

export const RESET_TTL_MS = 30 * 60_000;
export const MAX_RESETS_PER_HOUR = 3;
export const RECOVERY_CODES = 10;

const hash = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const appUrl = () => (process.env.FRONTEND_URL || process.env.APP_URL || "http://localhost:5173").replace(/\/$/, "");
const isAdmin = (user) => ["enterprise_admin", "system_admin"].includes(user.role?.name);

/** One person by email, whatever the capitals. Emails are unique across ExecUI. */
export const userByEmail = (email, include = { tenant: true, role: true }) =>
  runUnscoped(() => prisma.user.findFirst({
    where: { email: { equals: String(email ?? "").trim(), mode: "insensitive" } }, include,
  }));

async function mail(user, { subject, context, lines, button }) {
  const brand = await brandingFor(user.tenantId);
  const body = lines.map((l) => `<p>${l}</p>`).join("");
  const link = button
    ? `<p><a href="${button.url}" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px">${esc(button.label)}</a></p><p style="font-size:13px;color:#555">If the button doesn't work, copy this address into your browser:<br>${button.url}</p>`
    : "";
  const text = [...lines.map((l) => l.replace(/<[^>]+>/g, "")), button ? `${button.label}: ${button.url}` : ""].filter(Boolean).join("\n\n");
  return sendEmail({
    tenantId: user.tenantId, to: user.email, from: senderFor(brand), context,
    subject: `${subject} — ${brand.productName}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111"><p>Hi ${esc(user.firstName)},</p>${body}${link}</div>`,
    text: `Hi ${user.firstName},\n\n${text}`,
  });
}

const idLine = (user) => (user.employeeId ? `Your employee ID is <b>${esc(user.employeeId)}</b>. You need it, with your email and password, to sign in.` : "Ask your administrator for your employee ID. You need it, with your email and password, to sign in.");

/**
 * Email whoever owns this address what they need to get back in. Returns what it
 * did for logs and tests; the caller must not pass that on to the browser.
 */
export async function requestAccess(email, { ip } = {}) {
  const user = await userByEmail(email);
  if (!user || !user.isActive) return { sent: false, reason: "no_account" };

  const recent = await prisma.passwordReset.count({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
  if (recent >= MAX_RESETS_PER_HOUR) return { sent: false, reason: "too_many" };
  // Counted even when no link goes out, so nobody's inbox can be flooded.
  const token = crypto.randomBytes(32).toString("base64url");
  const record = (usable) => prisma.$transaction([
    prisma.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.passwordReset.create({
      data: {
        tokenHash: hash(token), userId: user.id, tenantId: user.tenantId,
        expiresAt: new Date(Date.now() + RESET_TTL_MS), usedAt: usable ? null : new Date(), ip: ip ? String(ip).slice(0, 64) : null,
      },
    }),
  ]);

  if (!isAdmin(user) && (await isSsoEnforced(user.tenantId))) {
    await record(false);
    await mail(user, {
      subject: "Signing in", context: "auth:password_reset",
      lines: [`${esc(user.tenant.name)} uses single sign-on, so there is no separate password here.`, "On the sign-in page, enter your work email and choose “Sign in with SSO”."],
      button: { label: "Go to sign in", url: `${appUrl()}/login` },
    });
    return { sent: true, reason: "sso" };
  }
  if (!user.passwordHash || user.status === "invited") {
    await record(false);
    await mail(user, {
      subject: "Finish joining", context: "auth:password_reset",
      lines: [
        `Your account at ${esc(user.tenant.name)} is ready but you haven't set a password yet.`,
        `Enterprise code: <b>${esc(user.tenant.code)}</b><br>Employee ID: <b>${esc(user.employeeId ?? "ask your administrator")}</b>`,
      ],
      button: { label: "Join your enterprise", url: `${appUrl()}/login?mode=employee` },
    });
    return { sent: true, reason: "invited" };
  }

  await record(true);
  // After the #, so the token never reaches a server log or a referrer.
  const url = `${appUrl()}/login#reset=${token}`;
  if (!emailConfigured() && process.env.NODE_ENV !== "production") log.warn?.("password_reset_dev_only", { url, note: "RESEND_API_KEY is not set; this link is only logged in development" });
  const r = await mail(user, {
    subject: "Reset your password", context: "auth:password_reset",
    lines: [
      "Someone asked to reset the password for this account. Use the link below to choose a new one. It works once and expires in 30 minutes.",
      idLine(user),
      "If this wasn't you, ignore this email. Your password hasn't changed.",
    ],
    button: { label: "Choose a new password", url },
  });
  return { sent: r.sent, reason: "reset", token };
}

/** Set the new password. The token is claimed first, so it can't be used twice. */
export async function resetPassword({ token, password }, { ip } = {}) {
  const expired = () => new ApiError("This link has expired or was already used. Ask for a new one.", 410);
  const row = await prisma.passwordReset.findUnique({ where: { tokenHash: hash(token ?? "") }, include: { user: { include: { tenant: true, role: true } } } });
  if (!row || row.usedAt || row.expiresAt < new Date() || !row.user.isActive) throw expired();
  if (!isAdmin(row.user) && (await isSsoEnforced(row.tenantId))) throw new ApiError("Your organization now requires single sign-on.", 409);

  const passwordHash = await bcrypt.hash(String(password), 10);
  const claimed = await prisma.passwordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (!claimed.count) throw expired();

  // The link only reaches someone who can read this inbox.
  await prisma.user.update({ where: { id: row.userId }, data: { passwordHash, passwordChangedAt: new Date(), emailVerifiedAt: row.user.emailVerifiedAt ?? new Date() } });
  await prisma.userSession.updateMany({ where: { userId: row.userId, isActive: true }, data: { isActive: false, endedAt: new Date() } });
  await prisma.auditLog.create({
    data: { userId: row.userId, tenantId: row.tenantId, action: "password_reset", resource: "security", detail: "Password reset by email link; all sessions ended", ipAddress: ip ?? null },
  }).catch(() => {});
  await mail(row.user, {
    subject: "Your password was changed", context: "auth:password_changed",
    lines: ["Your password was just changed and every device was signed out.", idLine(row.user), "If you didn't do this, ask for a new reset link straight away and tell your administrator."],
    button: { label: "Sign in", url: `${appUrl()}/login` },
  }).catch(() => {});
  return { ok: true, email: row.user.email, employeeId: row.user.employeeId, twoFactor: row.user.mfaEnabled };
}

export async function pruneResets(now = new Date()) {
  const r = await prisma.passwordReset.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 24 * 3600_000) } } });
  return r.count;
}

// ── Two-factor ───────────────────────────────────────────────────────────────
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const tidy = (code) => String(code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** A fresh set of recovery codes, replacing any earlier ones. Shown once. */
export async function issueRecoveryCodes(userId) {
  const codes = Array.from({ length: RECOVERY_CODES }, () => {
    const raw = Array.from({ length: 12 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");
    return raw.match(/.{4}/g).join("-");
  });
  await prisma.user.update({ where: { id: userId }, data: { mfaRecoveryCodes: codes.map((c) => hash(tidy(c))) } });
  return codes;
}

/** An authenticator code, or an unused recovery code (which is then used up). */
export async function checkSecondFactor(user, code) {
  if (verifyTotp(openText(user.mfaSecret), code)) return { ok: true, recovery: false };
  const h = hash(tidy(code));
  if (tidy(code).length !== 12 || !user.mfaRecoveryCodes?.includes(h)) return { ok: false };
  const left = user.mfaRecoveryCodes.filter((c) => c !== h);
  const used = await prisma.user.updateMany({ where: { id: user.id, mfaRecoveryCodes: { has: h } }, data: { mfaRecoveryCodes: { set: left } } });
  if (!used.count) return { ok: false };
  await prisma.auditLog.create({
    data: { userId: user.id, tenantId: user.tenantId, action: "mfa_recovery_code_used", resource: "security", detail: `${left.length} recovery code${left.length === 1 ? "" : "s"} left` },
  }).catch(() => {});
  return { ok: true, recovery: true, left: left.length };
}

// ── What an administrator can do for a member ────────────────────────────────
async function member(tenantId, id) {
  const user = await prisma.user.findFirst({ where: { id, tenantId }, include: { tenant: true, role: true } });
  if (!user || user.status === "removed") throw new NotFoundError("User not found");
  return user;
}

export async function adminResetMfa(tenantId, actorId, id) {
  const user = await member(tenantId, id);
  if (user.id === actorId) throw new ValidationError("Turn off your own two-factor from Account → Security.");
  if (!user.mfaEnabled) throw new ValidationError("This person doesn't have two-factor turned on.");
  await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: [] } });
  await prisma.userSession.updateMany({ where: { userId: user.id, isActive: true }, data: { isActive: false, endedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: actorId, tenantId, action: "mfa_reset_by_admin", resource: "user", resourceId: user.id, detail: `Two-factor reset for ${user.email}` } });
  mail(user, {
    subject: "Two-factor was reset", context: "auth:mfa_reset",
    lines: ["An administrator turned off two-factor authentication on your account and signed you out everywhere.", "Sign in with your email, password and employee ID, then turn it on again under Account → Security.", "If you didn't ask for this, contact your administrator."],
  }).catch(() => {});
  return { ok: true };
}

/** Sends the joining details again, or a reset link to someone who has joined. */
export async function adminSendAccess(tenantId, actorId, id) {
  const user = await member(tenantId, id);
  if (!user.isActive) throw new ValidationError("This person is suspended. Reactivate them first.");
  if (!emailConfigured()) throw new ApiError("Email isn't set up on this server, so nothing was sent.", 503);
  const r = await requestAccess(user.email);
  if (r.reason === "too_many") throw new ApiError("Three emails have gone to this person in the last hour. Try again later.", 429);
  if (!r.sent) throw new ApiError("The email couldn't be sent. Check the address and try again.", 502);
  await prisma.auditLog.create({ data: { userId: actorId, tenantId, action: "access_email_sent", resource: "user", resourceId: user.id, detail: `Sign-in help emailed to ${user.email}` } });
  return { ok: true, kind: r.reason };
}
