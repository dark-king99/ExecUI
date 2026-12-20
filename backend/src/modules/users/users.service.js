import prisma from "../../config/database.js";
import bcrypt from "bcrypt";
import crypto from "crypto";
import { ValidationError, NotFoundError, ConflictError, isForeignKeyError } from "../../lib/errors.js";
import { runUnscoped } from "../../lib/tenantContext.js";
import { sendEmail } from "../../lib/email.js";
import { brandingFor, senderFor } from "../settings/settings.service.js";

export const createUser = async (data) => {

  const passwordHash = await bcrypt.hash(data.password, 10);

  return prisma.user.create({
    data: {
      email: data.email,
      passwordHash,
      firstName: data.firstName,
      lastName: data.lastName,
      roleId: data.roleId,
      tenantId: data.tenantId
    }
  });

};

// ── Invite / create user ──────────────────────────────────────────────────────
// Employee IDs are opaque 7-character codes (lowercase letters + digits) that
// double as a login credential, so they're random rather than sequential and
// are never displayed in the app outside the one-time issuance moment.
const EMP_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export const EMP_ID_RE = /^[a-z0-9]{7}$/;

function randomEmployeeId() {
  let id = "";
  for (let i = 0; i < 7; i++) id += EMP_ALPHABET[crypto.randomInt(EMP_ALPHABET.length)];
  return id;
}

// A random, unused 7-char employee ID for a tenant.
async function nextEmployeeId(tenantId) {
  for (let i = 0; i < 25; i++) {
    const id = randomEmployeeId();
    const taken = await prisma.user.findFirst({ where: { tenantId, employeeId: id }, select: { id: true } });
    if (!taken) return id;
  }
  return randomEmployeeId(); // 36^7 space — collisions here are effectively impossible
}

// ── Provision an employee ─────────────────────────────────────────────────────
// The admin issues the employee ID; the account is created in "invited" status
// with no password. The employee completes signup via /auth/employee-signup.
export async function inviteMember(tenantId, actorId, body = {}) {
  const { email, firstName, lastName, employeeId: rawEmployeeId, roleId: rawRoleId, role: roleName, department, jobTitle, phone } = body;

  if (!email || !firstName || !lastName) {
    throw new ValidationError("Email, first name and last name are required");
  }

  // Resolve roleId — accept UUID directly or fall back to name lookup → default
  // A role id is honoured only if the role is this organization's. Unchecked,
  // an id from another tenant — a platform system_admin role, say — would put
  // the new member in it.
  let resolvedRoleId = rawRoleId && rawRoleId.length === 36
    ? (await prisma.role.findFirst({ where: { id: rawRoleId, tenantId: tenantId }, select: { id: true } }))?.id ?? null
    : null;
  if (!resolvedRoleId && roleName) {
    const found = await prisma.role.findFirst({ where: { tenantId: tenantId, name: roleName } });
    resolvedRoleId = found?.id ?? null;
  }
  if (!resolvedRoleId) {
    const fallback = await prisma.role.findFirst({
      where: { tenantId: tenantId, NOT: { name: "enterprise_admin" } },
      orderBy: { name: "asc" },
    });
    resolvedRoleId = fallback?.id;
  }
  if (!resolvedRoleId) throw new Error("No valid role found for this tenant");

  // Employee ID code — admin-issued, unique within the enterprise. Auto-assign if
  // omitted; a supplied one must be exactly 7 letters/digits.
  const provided = rawEmployeeId && String(rawEmployeeId).trim().toLowerCase();
  if (provided && !EMP_ID_RE.test(provided)) {
    throw new ValidationError("Employee ID must be 7 characters (letters and numbers).");
  }
  // Emails are unique across ExecUI. Say so plainly (without saying which
  // organization has it) instead of letting the database refuse the insert.
  if (await runUnscoped(() => prisma.user.findFirst({ where: { email: { equals: String(email).trim(), mode: "insensitive" } }, select: { id: true } }))) {
    throw new ConflictError("An account with this email address already exists.");
  }
  const employeeId = provided || (await nextEmployeeId(tenantId));
  const dupe = await prisma.user.findFirst({ where: { tenantId: tenantId, employeeId } });
  if (dupe) throw new ConflictError(`Employee ID "${employeeId}" is already in use.`);

  const user = await prisma.user.create({
    // No password yet — the employee sets it when they complete signup.
    data: {
      email, firstName, lastName, employeeId,
      status: "invited", isActive: true,
      roleId: resolvedRoleId, tenantId: tenantId, department, jobTitle, phone,
    },
    include: { role: true },
  });
  await prisma.auditLog.create({
    data: { userId: actorId, tenantId: tenantId, action: "create_user", resource: "user", resourceId: user.id, detail: `Provisioned employee ${employeeId} (${email})` },
  });

  // Send the invite email via Resend (no-op/skip if email isn't configured).
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, code: true } });
  // The person being invited works for the tenant, not for us — the mail says
  // whatever they've branded the product as.
  const brand = await brandingFor(tenantId);
  sendEmail({
    tenantId: tenantId, userId: actorId, to: email, context: "auth:invite",
    from: senderFor(brand),
    subject: `You've been invited to ${tenant?.name ?? "your enterprise"} on ${brand.productName}`,
    html: `<div style="font-family:system-ui,sans-serif;line-height:1.6">
      <h2>Welcome to ${tenant?.name ?? brand.productName} 👋</h2>
      <p>Hi ${firstName}, an admin has created your account. Complete sign-up with:</p>
      <ul>
        <li><b>Enterprise code:</b> ${tenant?.code ?? "(ask your admin)"}</li>
        <li><b>Employee ID:</b> ${employeeId}</li>
        <li><b>Email:</b> ${email}</li>
      </ul>
      <p>Choose “Join Enterprise” on the sign-in screen, enter these, and set your password.</p>
    </div>`,
  }).catch(() => {});

  return user;
}

// ── Change a member's role ────────────────────────────────────────────────────
/**
 * Move a member to another of this organization's roles. Callers decide who
 * may do this; here we only refuse what is never valid: a role from another
 * tenant, a member from another tenant.
 */
export async function changeMemberRole(tenantId, actorId, userId, roleId) {
  const [member, role] = await Promise.all([
    prisma.user.findFirst({ where: { id: String(userId), tenantId }, include: { role: true } }),
    prisma.role.findFirst({ where: { id: String(roleId), tenantId } }),
  ]);
  if (!member) throw new NotFoundError("User not found");
  if (!role) throw new ValidationError("That role doesn't exist in this organization.");
  const user = await prisma.user.update({ where: { id: member.id }, data: { roleId: role.id }, include: { role: true } });
  await prisma.auditLog.create({
    data: { userId: actorId, tenantId, action: "update_user", resource: "user", resourceId: member.id, detail: `Role ${member.role?.name ?? "none"} → ${role.name}` },
  });
  return user;
}

// ── Remove a member ───────────────────────────────────────────────────────────
/**
 * Someone who never did anything is deleted outright. Everyone else appears in
 * the audit log, on deals and in payroll, which the database won't let us orphan:
 * their access, credentials and contact details go, and their name stays on the
 * work they did. Either way the email address can be used again.
 */
export async function removeMember(tenantId, actorId, id) {
  if (id === actorId) throw new ValidationError("Cannot delete your own account");
  const user = await prisma.user.findFirst({ where: { id, tenantId, status: { not: "removed" } } });
  if (!user) throw new NotFoundError("User not found");
  let deleted = true;
  try {
    await prisma.user.delete({ where: { id } });
  } catch (err) {
    if (!isForeignKeyError(err)) throw err;
    deleted = false;
    await prisma.userSession.updateMany({ where: { userId: id, isActive: true }, data: { isActive: false, endedAt: new Date() } });
    await prisma.user.update({
      where: { id },
      data: {
        isActive: false, status: "removed", email: `removed-${id}@removed.invalid`, employeeId: null,
        passwordHash: null, mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: [],
        phone: null, avatarUrl: null, externalId: null, ssoSubject: null, updatedAt: new Date(),
      },
    });
  }
  await prisma.auditLog.create({
    data: { userId: actorId, tenantId, action: "delete_user", resource: "user", resourceId: id, detail: `Removed ${user.email}${deleted ? "" : " (their past work keeps their name)"}` },
  });
  return { success: true, deleted };
}
