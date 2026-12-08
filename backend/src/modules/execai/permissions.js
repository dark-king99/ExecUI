/**
 * ExecAI Permission Resolver — answers exactly one question:
 *
 *     Is this person allowed to perform this operation on this resource?
 *
 * It knows nothing about approvals. Whether an allowed operation also needs a
 * second person's sign-off is execai/approvalPolicy.js, and is only asked once
 * this has said yes.
 *
 * The hierarchy, highest first. A lower level never overrides a higher one:
 *   1. platform security   prohibited operations; the platform kill switch
 *   2. tenant isolation    tenant comes from the session, never from the model;
 *                          every target is looked up inside that tenant
 *   3. enterprise policy   the tenant kill switch; modules switched off for ExecAI
 *   4. role & permissions  plan ∩ department access, then the action's permission
 *   5. resource access     the action's `authorize` (ownership, state, existence)
 * ExecAI holds no permissions of its own: it acts with exactly the caller's.
 */
import prisma from "../../config/database.js";
import { accessFor, intersectWithPlan } from "../access/access.policy.js";
import { entitlementsFor } from "../billing/plans.config.js";
import {
  DECISIONS as D, PROHIBITED, canFor, canPerform, deny, getAction, isAdminRole, missingFields, validateInput,
} from "../assistant/assistant.actions.js";
import { platformWritesDisabled } from "./policy.service.js";
import { getRecordAction } from "./recordActions.js";

/** The permission keys a user's role holds, read fresh — never from a cache or a token. */
export async function loadPermissions(userId) {
  const user = await prisma.user.findFirst({
    where: { id: userId },
    select: { role: { select: { rolePermissions: { select: { permission: { select: { key: true } } } } } } },
  });
  return new Set(user?.role?.rolePermissions?.map(({ permission }) => permission.key) ?? []);
}

/**
 * Rebuild a caller's authority from the database, as it is NOW. Used before
 * executing anything that was decided earlier (an approved request), so a
 * permission revoked in the meantime takes effect.
 */
export async function currentContext(tenantId, userId) {
  const [user, tenant] = await Promise.all([
    prisma.user.findFirst({ where: { id: userId, tenantId }, select: { id: true, isActive: true, status: true, department: true, role: { select: { name: true } } } }),
    prisma.tenant.findFirst({ where: { id: tenantId }, select: { id: true, plan: true, planSolutions: true } }),
  ]);
  if (!user || !tenant || !user.isActive) return null;
  const role = user.role?.name ?? null;
  const access = intersectWithPlan(accessFor({ role, department: user.department }), entitlementsFor(tenant.plan, tenant.planSolutions ?? []));
  const permissions = isAdminRole(role) ? new Set() : await loadPermissions(userId);
  return { tenantId, userId, role, access, permissions };
}

/** Resolve an action id from either registry: domain actions or generic record writes. */
export function resolveAction(actionId) {
  return getAction(actionId) ?? getRecordAction(actionId);
}

/**
 * Decide whether `ctx` may run `actionId` with `rawInput`. Never throws for an
 * ordinary refusal; returns `{ decision, message, ... }`. On AUTHORIZED it
 * also returns the validated input and the resolved target for the next stage.
 */
export async function resolvePermission(ctx, actionId, rawInput, policy) {
  // 1. Platform
  if (typeof actionId === "string" && Object.hasOwn(PROHIBITED, actionId)) {
    return { decision: D.POLICY_BLOCKED, message: PROHIBITED[actionId] };
  }
  const action = resolveAction(actionId);
  if (!action) return { decision: D.UNSUPPORTED_ACTION, message: "ExecAI can't do that yet; it isn't one of its supported actions." };
  if (platformWritesDisabled()) {
    return { decision: D.POLICY_BLOCKED, action, message: "ExecAI changes are switched off across the platform right now. Reading still works." };
  }
  // 2. Tenant isolation: the tenant is the session's. There is no input field
  //    an action accepts that names a tenant, and every lookup below is scoped.
  if (!ctx?.tenantId || !ctx?.userId) return { decision: D.PERMISSION_DENIED, action, message: "No signed-in user." };

  // 3. Enterprise policy
  if (policy?.writesSuspended) {
    return { decision: D.POLICY_BLOCKED, action, message: "Your organization has paused ExecAI changes. Reading still works; ask an administrator to resume them." };
  }
  if (policy?.disabledModules?.includes(action.section)) {
    return { decision: D.POLICY_BLOCKED, action, message: `Your organization doesn't let ExecAI make changes in ${action.section}.` };
  }

  // 4. Role, plan and permission — before looking at the input, so someone who
  //    can't do this at all is told that, not asked for more details.
  const allowed = action.record ? action.allowed(ctx) : canPerform(action, ctx);
  if (!allowed) {
    return { decision: D.PERMISSION_DENIED, action, message: permissionMessage(action, ctx) };
  }

  // Missing information is not a permission problem: ask only for what's absent.
  const missing = missingFields(action, rawInput);
  if (missing.length) {
    return { decision: D.MISSING_INFORMATION, action, missing, message: `Needed before this can run: ${missing.join(", ")}.` };
  }
  let input;
  try {
    input = action.record ? action.validate(rawInput) : validateInput(action, rawInput);
  } catch (e) {
    return { decision: D.INVALID_INPUT, action, message: e.message };
  }

  // 5. Resource-level access
  const full = { ...ctx, can: canFor(ctx) };
  let target = null;
  try {
    if (action.authorize) target = (await action.authorize.call(action, full, input)) ?? null;
  } catch (e) {
    if (e.decision) return { decision: e.decision, action, input, message: e.message, ...(e.missing ? { missing: e.missing } : {}) };
    throw e;
  }
  return { decision: D.AUTHORIZED, action, input, target };
}

function permissionMessage(action, ctx) {
  if (action.adminOnly && !isAdminRole(ctx.role)) return "Only an administrator can do this.";
  if (action.permission && !isAdminRole(ctx.role) && !ctx.permissions?.has(action.permission)) {
    return `Your role doesn't include the ${action.permission} permission this needs. An administrator can grant it in Settings → Roles.`;
  }
  return "Your role or your organization's plan doesn't include this part of ExecUI.";
}

export { deny };
