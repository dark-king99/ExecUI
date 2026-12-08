/**
 * ExecAI enterprise policy: how an organization's administrators have chosen to
 * constrain ExecAI, inside the platform floor.
 *
 * The floor isn't stored anywhere an administrator can reach. It is code:
 *   - critical (risk 4) operations are never executed by ExecAI;
 *   - high-risk (risk 3) operations always need someone else's approval;
 *   - nobody approves their own high-risk request;
 *   - the platform kill switch (EXECAI_WRITES_DISABLED) beats every tenant setting.
 * The settings below can only add requirements on top of that.
 */
import prisma from "../../config/database.js";
import { ACTIONS } from "../assistant/assistant.actions.js";

export const MODULES = ["crm", "marketing", "network", "services", "workspace"];

export const DEFAULTS = Object.freeze({
  writesSuspended: false,
  suspendedReason: null,
  suspendedAt: null,
  suspendedById: null,
  disabledModules: [],
  requireApproval: [],
  approveModerate: false,
  twoPersonActions: [],
  approverIds: [],
  bulkLimit: 10,
  allowExternalComms: true,
  approvalTtlHours: 72,
  maxWritesPerRun: 8,
});

const LIMITS = { bulkLimit: [1, 100], approvalTtlHours: [1, 336], maxWritesPerRun: [1, 25] };

/** True when the platform operator has switched ExecAI writes off everywhere. */
export const platformWritesDisabled = () => /^(1|true|yes)$/i.test(process.env.EXECAI_WRITES_DISABLED || "");

export async function getPolicy(tenantId) {
  const row = await prisma.execAiPolicy.findFirst({ where: { tenantId } });
  return { ...DEFAULTS, ...(row ?? {}), tenantId };
}

const bad = (message) => Object.assign(new Error(message), { status: 400 });

function cleanList(value, allowed, label) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw bad(`${label} must be a list.`);
  const out = [...new Set(value.map(String))];
  const unknown = out.filter((v) => !allowed.has(v));
  if (unknown.length) throw bad(`Unknown ${label}: ${unknown.join(", ")}.`);
  return out;
}

/**
 * Update the policy. Only an administrator reaches this (route guard), and
 * never through ExecAI: there is no action for it, by design (execai_change_policy
 * is prohibited).
 */
export async function updatePolicy(tenantId, actorId, body = {}) {
  const actionIds = new Set(Object.keys(ACTIONS));
  const data = {};
  const modules = cleanList(body.disabledModules, new Set(MODULES), "modules");
  if (modules) data.disabledModules = modules;
  const req = cleanList(body.requireApproval, actionIds, "actions");
  if (req) data.requireApproval = req;
  const two = cleanList(body.twoPersonActions, actionIds, "actions");
  if (two) data.twoPersonActions = two;
  if (body.approverIds !== undefined) {
    if (!Array.isArray(body.approverIds)) throw bad("Approvers must be a list.");
    const ids = [...new Set(body.approverIds.map(String))];
    const found = await prisma.user.findMany({ where: { id: { in: ids }, tenantId, isActive: true }, select: { id: true } });
    if (found.length !== ids.length) throw bad("Every approver must be an active member of this organization.");
    data.approverIds = ids;
  }
  for (const key of ["approveModerate", "allowExternalComms"]) {
    if (body[key] !== undefined) data[key] = body[key] === true;
  }
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    if (body[key] === undefined) continue;
    const n = Number(body[key]);
    if (!Number.isInteger(n) || n < min || n > max) throw bad(`${key} must be a whole number from ${min} to ${max}.`);
    data[key] = n;
  }
  const row = await prisma.execAiPolicy.upsert({
    where: { tenantId },
    create: { tenantId, ...data, updatedById: actorId },
    update: { ...data, updatedById: actorId },
  });
  await prisma.auditLog.create({
    data: { tenantId, userId: actorId, action: "execai.policy_updated", resource: "execai", detail: `Changed: ${Object.keys(data).join(", ") || "nothing"}` },
  });
  return { ...DEFAULTS, ...row };
}

/** The enterprise kill switch: stops ExecAI writes; reads and the app keep working. */
export async function setSuspended(tenantId, actorId, suspended, reason = null) {
  const data = suspended
    ? { writesSuspended: true, suspendedReason: reason ? String(reason).slice(0, 300) : null, suspendedAt: new Date(), suspendedById: actorId }
    : { writesSuspended: false, suspendedReason: null, suspendedAt: null, suspendedById: null };
  const row = await prisma.execAiPolicy.upsert({
    where: { tenantId }, create: { tenantId, ...data, updatedById: actorId }, update: { ...data, updatedById: actorId },
  });
  await prisma.auditLog.create({
    data: { tenantId, userId: actorId, action: suspended ? "execai.writes_suspended" : "execai.writes_resumed", resource: "execai", detail: data.suspendedReason },
  });
  return { ...DEFAULTS, ...row };
}
