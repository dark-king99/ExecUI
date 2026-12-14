/**
 * ExecAI Execution Engine.
 *
 *   request → permission (permissions.js) → risk + approval (approvalPolicy.js)
 *           → execute now, or create a bound approval request
 *           → verify against the database → ledger + audit → outcome
 *
 * Nothing here trusts the model: the tenant and user come from the session,
 * the action and its risk from the registry, and success from a re-read of the
 * database. A failed or unverified action is reported as exactly that.
 */
import { createHash } from "crypto";
import prisma from "../../config/database.js";
import { captureFor } from "../../lib/analytics.js";
import { httpError } from "../../lib/errors.js";
import { log } from "../../lib/logger.js";
import { runWithTenant } from "../../lib/tenantContext.js";
import { DECISIONS as D, RISK_LABEL, canFor } from "../assistant/assistant.actions.js";
import { writableResources } from "../assistant/assistant.policy.js";
import { approvalRequirement, classifyRisk } from "./approvalPolicy.js";
import { createActionApproval } from "./approvals.js";
import { loadPermissions, resolvePermission, currentContext } from "./permissions.js";
import { getPolicy } from "./policy.service.js";

export const STATUS = Object.freeze({
  COMPLETED: "COMPLETED",
  PARTIALLY_COMPLETED: "PARTIALLY_COMPLETED",
  AWAITING_APPROVAL: "AWAITING_APPROVAL",
  NEEDS_USER_INPUT: "NEEDS_USER_INPUT",
  DENIED: "DENIED",
  FAILED: "FAILED",
});

// ── Hashing ──────────────────────────────────────────────────────────────────
/** Key-sorted JSON, so the same parameters always hash the same. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Binds an operation to its tenant, requester, action and exact parameters. */
export const paramsHash = (tenantId, userId, actionId, input) =>
  createHash("sha256").update(canonical({ tenantId, userId, actionId, input })).digest("hex");

const sha = (s) => createHash("sha256").update(s).digest("hex");

// ── Context ──────────────────────────────────────────────────────────────────
async function prepare(ctx) {
  const permissions = ctx.permissions instanceof Set ? ctx.permissions : await loadPermissions(ctx.userId);
  const full = { ...ctx, permissions };
  full.writable = ctx.writable ?? writableResources(ctx.access, { role: ctx.role, permissions: [...permissions] });
  full.can = canFor(full);
  return full;
}

const safeMessage = (e) => {
  const { status, message } = httpError(e);
  return status >= 500 ? "The operation failed inside ExecUI. Nothing was reported as done." : message;
};

// ── Ledger ───────────────────────────────────────────────────────────────────
async function record(ctx, data) {
  try {
    return await prisma.execAiExecution.create({ data: { tenantId: ctx.tenantId, userId: ctx.userId, ...data } });
  } catch (e) {
    if (e.code === "P2002") throw e;
    log.error("execai_ledger_failed", { tenantId: ctx.tenantId, actionId: data.actionId, error: e.message });
    return null;
  }
}

function outcome(status, decision, extra = {}) {
  return { status, decision, ...extra };
}

/** Replay a previous identical call instead of doing it twice. */
function replay(row) {
  const status = {
    completed: STATUS.COMPLETED, partially_completed: STATUS.PARTIALLY_COMPLETED,
    awaiting_approval: STATUS.AWAITING_APPROVAL, failed: STATUS.FAILED, executing: STATUS.FAILED,
  }[row.status] ?? STATUS.DENIED;
  return outcome(status, row.decision, {
    replayed: true, executionId: row.id, resultRef: row.resultRef, approvalId: row.approvalId,
    risk: row.riskLevel,
    message: row.status === "executing"
      ? "This exact operation is already running; it wasn't started again."
      : "This exact operation was already handled in this conversation; it wasn't repeated.",
  });
}

// ── Request ──────────────────────────────────────────────────────────────────
/**
 * Ask for one operation on behalf of the signed-in user.
 * `ctx`: { tenantId, userId, role, access, permissions?: Set } — from the session.
 */
export async function requestAction(rawCtx, actionId, rawInput, { runId = null, idempotencyKey = null, onPhase = null } = {}) {
  const phase = (p) => onPhase?.(p);
  phase("checking_permissions");
  const ctx = await prepare(rawCtx);
  const policy = await getPolicy(ctx.tenantId);
  const res = await resolvePermission(ctx, actionId, rawInput, policy);
  const action = res.action;
  const module = action?.section ?? "unknown";

  if (res.decision !== D.AUTHORIZED) {
    const needsInput = res.decision === D.MISSING_INFORMATION || res.decision === D.INVALID_INPUT;
    await record(ctx, {
      runId, actionId: String(actionId).slice(0, 80), module, riskLevel: action?.risk ?? 0, origin: "ai_executed",
      decision: res.decision, status: needsInput ? "needs_input" : "denied",
      paramsHash: sha(canonical(rawInput ?? null)), failureReason: res.message?.slice(0, 300),
    });
    return outcome(needsInput ? STATUS.NEEDS_USER_INPUT : STATUS.DENIED, res.decision, {
      message: res.message, missing: res.missing, actionId,
    });
  }

  const { input, target } = res;
  const risk = classifyRisk(action, ctx, input, target, policy);
  const requirement = approvalRequirement(action, risk, policy, actionId);
  const hash = paramsHash(ctx.tenantId, ctx.userId, actionId, input);
  const base = {
    runId, actionId, module, riskLevel: risk, paramsHash: hash,
    targetType: target?.type ?? null, targetId: target?.id ? String(target.id) : null,
  };

  if (requirement.blocked) {
    await record(ctx, { ...base, origin: "ai_executed", decision: D.POLICY_BLOCKED, status: "denied", failureReason: requirement.reason });
    return outcome(STATUS.DENIED, D.POLICY_BLOCKED, { message: requirement.reason, risk, actionId });
  }

  // The same call twice in one conversation is one operation.
  const key = idempotencyKey ?? (runId ? sha(`${runId}|${actionId}|${hash}`) : null);
  if (key) {
    const prior = await prisma.execAiExecution.findFirst({ where: { tenantId: ctx.tenantId, idempotencyKey: key } });
    if (prior) return replay(prior);
  }

  if (requirement.required) {
    phase("preparing_action");
    let approval;
    try {
      approval = await createActionApproval({ ctx, action, actionId, input, target, risk, hash, requirement, runId, policy });
    } catch (e) {
      if (!e.decision) throw e;
      await record(ctx, { ...base, origin: "ai_executed", decision: e.decision, status: "denied", failureReason: e.message });
      return outcome(STATUS.DENIED, e.decision, { message: e.message, risk, actionId });
    }
    await record(ctx, {
      ...base, origin: "ai_executed", decision: D.AUTHORIZED_WITH_APPROVAL, status: "awaiting_approval",
      approvalId: approval.id, idempotencyKey: key,
    }).catch((e) => (e.code === "P2002" ? null : Promise.reject(e)));
    return outcome(STATUS.AWAITING_APPROVAL, D.AUTHORIZED_WITH_APPROVAL, {
      approvalId: approval.id, risk, riskLabel: RISK_LABEL[risk], reason: requirement.reason,
      approvers: approval.approverNames, expiresAt: approval.expiresAt, actionId,
      message: `Prepared and sent for approval (${requirement.count === 2 ? "two approvers" : "one approver"}). It runs only once approved.`,
    });
  }

  return execute(ctx, action, actionId, input, { ...base, decision: D.AUTHORIZED, origin: "ai_executed", key, phase });
}

// ── Execute ──────────────────────────────────────────────────────────────────
async function verify(action, ctx, result, input) {
  if (typeof action.verify === "function") return action.verify(ctx, result, input);
  const id = result?.id;
  if (action.model && id) {
    const row = await prisma[action.model].findFirst({ where: { id: String(id), tenantId: ctx.tenantId }, select: { id: true } });
    return { ok: !!row, ref: row?.id ?? null };
  }
  return { ok: result !== null && result !== undefined, ref: id ?? null };
}

async function execute(ctx, action, actionId, input, { key, phase = () => {}, approvalId = null, approverIds = [], ...base }) {
  let row;
  try {
    row = await record(ctx, { ...base, approvalId, approverIds, idempotencyKey: key, status: "executing" });
  } catch (e) {
    if (e.code !== "P2002") throw e;
    return replay(await prisma.execAiExecution.findFirst({ where: { tenantId: ctx.tenantId, idempotencyKey: key } }));
  }
  const finish = (data) => {
    captureFor(ctx, "execai_action_finished", {
      action: actionId, status: data.status, risk: RISK_LABEL[base.riskLevel], approved_by_person: !!approvalId,
    });
    return row ? prisma.execAiExecution.update({ where: { id: row.id }, data: { ...data, completedAt: new Date() } }).catch(() => {}) : null;
  };

  phase("executing");
  let result;
  try {
    result = await action.run(ctx, input);
  } catch (e) {
    const message = safeMessage(e);
    await finish({ status: "failed", failureReason: message.slice(0, 300) });
    log.warn("execai_action_failed", { tenantId: ctx.tenantId, actionId, error: String(e.message).slice(0, 200) });
    return outcome(STATUS.FAILED, base.decision, { message, executionId: row?.id, risk: base.riskLevel, actionId });
  }

  phase("verifying");
  let check;
  try {
    check = await verify(action, ctx, result, input);
  } catch {
    check = { ok: false };
  }
  if (!check.ok) {
    await finish({ status: "failed", failureReason: "Ran, but the change couldn't be found afterwards." });
    return outcome(STATUS.FAILED, base.decision, {
      message: "ExecUI ran this but couldn't confirm the change afterwards, so it isn't reported as done. Check the record before retrying.",
      executionId: row?.id, risk: base.riskLevel, actionId,
    });
  }
  const status = check.partial ? STATUS.PARTIALLY_COMPLETED : STATUS.COMPLETED;
  await finish({
    status: check.partial ? "partially_completed" : "completed", verified: true,
    resultRef: check.ref ? String(check.ref).slice(0, 500) : null, external: check.external ?? null,
  });
  await prisma.auditLog.create({
    data: {
      tenantId: ctx.tenantId, userId: ctx.userId,
      action: `ai_agent.${actionId}`,
      resource: action.section,
      resourceId: base.targetId ?? (check.ref ? String(check.ref).slice(0, 190) : null),
      detail: `${action.title} ${action.effect === "create" ? "created" : action.effect === "send" ? "submitted for sending" : "updated"} by ExecAI` +
        `${base.origin === "human_approved" ? " after approval" : ""} (risk: ${RISK_LABEL[base.riskLevel]}).`,
    },
  }).catch((e) => log.error("ai_agent_audit_failed", { tenantId: ctx.tenantId, actionId, error: e.message }));

  return outcome(status, base.decision, {
    result, resultRef: check.ref ?? null, external: check.external ?? null,
    executionId: row?.id, risk: base.riskLevel, actionId, verified: true,
    message: check.external === "submitted"
      ? "Submitted to the provider. Delivery is confirmed per recipient as the provider reports it."
      : check.partial ? "Some of this was done and some wasn't; the result lists both." : "Done and confirmed.",
  });
}

// ── Approved operations ──────────────────────────────────────────────────────
/**
 * Run an approved ExecAI request, once. Everything is re-checked as of now:
 * the requester is still active, still holds the permissions, the target still
 * exists and is in a state the action may change, the policy still allows it,
 * and the parameters are byte-for-byte what was approved.
 */
export async function executeApproved(approvalId) {
  const request = await prisma.approvalRequest.findFirst({ where: { id: approvalId, kind: "execai" }, include: { decisions: true } });
  if (!request) return null;
  return runWithTenant({ tenantId: request.tenantId, userId: request.requestedById }, () => runApproved(request));
}

async function runApproved(request) {
  const claimed = await prisma.approvalRequest.updateMany({
    where: { id: request.id, status: "approved", executionStatus: "queued" },
    data: { executionStatus: "executing" },
  });
  if (!claimed.count) return null;

  const done = async (status, result, error = null) => {
    await prisma.approvalRequest.update({
      where: { id: request.id },
      data: { executionStatus: status, executionResult: result ?? undefined, executionError: error, executedAt: new Date() },
    });
    const { notifyExecution } = await import("./approvals.js");
    await notifyExecution(request, status, error);
    return { status, result, error };
  };

  const ctx = await currentContext(request.tenantId, request.requestedById);
  if (!ctx) return done("failed", null, "The person who asked for this is no longer an active member, so it wasn't run.");
  const full = await prepare(ctx);
  const policy = await getPolicy(request.tenantId);
  const res = await resolvePermission(full, request.actionId, request.params, policy);
  if (res.decision !== D.AUTHORIZED) return done("failed", null, `Not run: ${res.message}`);
  if (paramsHash(request.tenantId, request.requestedById, request.actionId, res.input) !== request.paramsHash) {
    return done("failed", null, "Not run: the parameters differ from what was approved. Ask for it again.");
  }
  const risk = classifyRisk(res.action, full, res.input, res.target, policy);
  const requirement = approvalRequirement(res.action, risk, policy, request.actionId);
  if (requirement.blocked) return done("failed", null, `Not run: ${requirement.reason}`);
  if (risk > (request.riskLevel ?? risk)) return done("failed", null, "Not run: this operation is riskier now than when it was approved. Ask for it again.");

  const approverIds = [...new Set(request.decisions.filter((d) => d.decision === "approve").map((d) => d.userId))];
  const out = await execute(full, res.action, request.actionId, res.input, {
    runId: request.runId, actionId: request.actionId, module: res.action.section, riskLevel: risk, paramsHash: request.paramsHash,
    targetType: res.target?.type ?? null, targetId: res.target?.id ? String(res.target.id) : null,
    decision: D.AUTHORIZED_WITH_APPROVAL, origin: "human_approved", key: `approval:${request.id}`,
    approvalId: request.id, approverIds,
  });
  const summary = { status: out.status, resultRef: out.resultRef ?? null, external: out.external ?? null, message: out.message };
  return done(out.status === STATUS.FAILED ? "failed" : "completed", summary, out.status === STATUS.FAILED ? out.message : null);
}
