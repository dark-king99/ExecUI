/**
 * ExecAI Approval Manager — binds an authorized-but-gated operation to a
 * persistent approval request, and decides who may approve it.
 *
 * Uses the platform's existing ApprovalRequest (kind "execai"), so ExecAI
 * approvals sit in the same inbox as every other sign-off.
 *
 * Who may approve:
 *   - an enterprise administrator, or someone the organization named as an
 *     ExecAI approver (policy.approverIds);
 *   - who could perform this category of action themselves (an approver must
 *     hold the permission they are vouching for);
 *   - who is not the requester. Self-approval of ExecAI requests is never
 *     allowed; there is no tenant setting that turns it on.
 */
import prisma from "../../config/database.js";
import { log } from "../../lib/logger.js";
import { DECISIONS as D, RISK_LABEL, canPerform, deny, isAdminRole } from "../assistant/assistant.actions.js";
import { notify } from "../notifications/notifications.service.js";
import { currentContext, resolveAction } from "./permissions.js";
import { getPolicy } from "./policy.service.js";

const nameOf = (u) => `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email;

/** May this person approve this category of action, as things stand now? */
async function eligible(tenantId, userId, action, policy) {
  const ctx = await currentContext(tenantId, userId);
  if (!ctx) return false;
  if (!isAdminRole(ctx.role) && !policy.approverIds.includes(userId)) return false;
  return action.record ? action.allowed({ ...ctx, writable: await writableFor(ctx) }) : canPerform(action, ctx);
}

async function writableFor(ctx) {
  const { writableResources } = await import("../assistant/assistant.policy.js");
  return writableResources(ctx.access, { role: ctx.role, permissions: [...ctx.permissions] });
}

export async function eligibleApprovers(tenantId, requesterId, action, policy) {
  const candidates = await prisma.user.findMany({
    where: {
      tenantId, isActive: true, id: { not: requesterId },
      OR: [{ role: { name: { in: ["enterprise_admin", "system_admin"] } } }, { id: { in: policy.approverIds } }],
    },
    select: { id: true, firstName: true, lastName: true, email: true },
    take: 50,
  });
  const out = [];
  for (const c of candidates) if (await eligible(tenantId, c.id, action, policy)) out.push(c);
  return out;
}

/** Create (or reuse) the approval request for one exact operation. */
export async function createActionApproval({ ctx, action, actionId, input, target, risk, hash, requirement, runId, policy }) {
  // The same operation already waiting? Point at it rather than asking twice.
  const existing = await prisma.approvalRequest.findFirst({
    where: { tenantId: ctx.tenantId, kind: "execai", status: "pending", requestedById: ctx.userId, paramsHash: hash },
  });
  if (existing) return { id: existing.id, approverNames: existing.steps?.[0]?.approverNames ?? [], expiresAt: existing.expiresAt };

  const approvers = await eligibleApprovers(ctx.tenantId, ctx.userId, action, policy);
  if (approvers.length < requirement.count) {
    throw deny(D.POLICY_BLOCKED, requirement.count === 2
      ? "This needs two approvers, and your organization doesn't have two other people who can approve it."
      : "This needs approval, and nobody else in your organization can approve it. An administrator can name ExecAI approvers in ExecAI controls.");
  }
  const requester = await prisma.user.findFirst({ where: { id: ctx.userId }, select: { firstName: true, lastName: true, email: true } });
  const consequences = typeof action.consequences === "function" ? action.consequences(input, target) : null;
  const expiresAt = new Date(Date.now() + policy.approvalTtlHours * 3_600_000);
  const title = `${action.title}${target?.label ? `: ${target.label}` : ""}`.slice(0, 200);

  const row = await prisma.approvalRequest.create({
    data: {
      tenantId: ctx.tenantId,
      kind: "execai",
      title,
      summary: `${requester ? nameOf(requester) : "A member"} asked ExecAI to: ${action.description}`.slice(0, 1000),
      resource: target?.type ?? action.section,
      recordId: target?.id ? String(target.id) : null,
      recordLabel: target?.label ? String(target.label).slice(0, 200) : null,
      steps: [{
        name: requirement.count === 2 ? "Two-person approval" : "Approval",
        approvers: { type: "execai" },
        approverIds: approvers.map((a) => a.id),
        approverNames: approvers.map(nameOf),
        requiredCount: requirement.count,
        status: "pending",
      }],
      currentStep: 0,
      status: "pending",
      requestedById: ctx.userId,
      actionId,
      params: input,
      paramsHash: hash,
      riskLevel: risk,
      reason: requirement.reason,
      consequences,
      expiresAt,
      runId,
    },
  });
  const { notifyStep } = await import("../approvals/approvals.service.js");
  await notifyStep(ctx.tenantId, row, 0);
  log.info("execai_approval_requested", { tenantId: ctx.tenantId, approvalId: row.id, actionId, risk: RISK_LABEL[risk] });
  return { id: row.id, approverNames: approvers.map(nameOf), expiresAt };
}

/**
 * Checked on every decision on an ExecAI request, in addition to the general
 * rule (you must be an approver on the current step).
 */
export async function assertCanDecide(request, userId) {
  if (request.requestedById === userId) {
    throw Object.assign(new Error("You can't approve your own ExecAI request. Someone else has to."), { status: 403 });
  }
  if (request.expiresAt && new Date(request.expiresAt) <= new Date()) {
    await expire(request);
    throw Object.assign(new Error("This approval request has expired. Ask ExecAI again if it's still needed."), { status: 409 });
  }
  const action = resolveAction(request.actionId);
  const policy = await getPolicy(request.tenantId);
  if (!action || !(await eligible(request.tenantId, userId, action, policy))) {
    throw Object.assign(new Error("You're no longer able to approve this kind of action."), { status: 403 });
  }
}

/** Mark a pending ExecAI request expired, with its ledger entry. */
export async function expire(request) {
  const n = await prisma.approvalRequest.updateMany({ where: { id: request.id, status: "pending" }, data: { status: "expired", decidedAt: new Date() } });
  if (n.count) {
    await settleLedger(request.id, "expired");
    await tell(request, `${request.title} expired before it was approved`, "It wasn't run.");
  }
}

/** Close the "awaiting approval" ledger row once the request is decided. */
export async function settleLedger(approvalId, status) {
  await prisma.execAiExecution.updateMany({
    where: { approvalId, status: "awaiting_approval" },
    data: { status, completedAt: new Date() },
  }).catch(() => {});
}

export async function notifyExecution(request, status, error) {
  await tell(request,
    status === "completed" ? `${request.title} — approved and done` : `${request.title} — approved but not completed`,
    error ?? null);
}

async function tell(request, title, body) {
  if (!request.requestedById) return;
  await notify({
    tenantId: request.tenantId, userId: request.requestedById, type: "approval",
    title, body, link: `/approvals?request=${request.id}`, actorName: "ExecAI",
  }).catch((e) => log.warn?.("execai_notify_failed", { approvalId: request.id, error: e.message }));
}
