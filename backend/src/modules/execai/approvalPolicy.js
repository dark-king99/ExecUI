/**
 * ExecAI Risk Classifier and Approval Policy — answers a different question
 * from the permission resolver:
 *
 *     This person IS allowed to do this. Does this particular operation also
 *     need another person to authorize it before it runs?
 *
 * Only ever called after execai/permissions.js has returned AUTHORIZED. An
 * approval never grants a permission: the requester must still hold every
 * permission when the approved action finally runs.
 *
 * Risk comes from the registry and the validated input, never from the model:
 *   1 low       runs straight away
 *   2 moderate  runs straight away, audited; the enterprise may require approval
 *   3 high      always needs approval (platform floor — no tenant setting removes it)
 *   4 critical  never run by ExecAI
 */
import { RISK, RISK_LABEL } from "../assistant/assistant.actions.js";

/** The operation's risk. `riskFor` can raise the registry's level, never lower it. */
export function classifyRisk(action, ctx, input, target, policy) {
  const base = action.risk ?? RISK.MODERATE;
  let level = base;
  if (typeof action.riskFor === "function") {
    const dynamic = Number(action.riskFor.call(action, ctx, input, target, policy));
    if (Number.isInteger(dynamic)) level = Math.max(base, dynamic);
  }
  // Anything that sends to people outside the organization is high risk at least.
  if (action.externalComms) level = Math.max(level, RISK.HIGH);
  return Math.min(RISK.CRITICAL, Math.max(RISK.LOW, level));
}

/**
 * What the policy requires for an authorized operation at `risk`.
 * Returns { required, blocked, reason, approvers: { count } }.
 */
export function approvalRequirement(action, risk, policy, actionId) {
  if (risk >= RISK.CRITICAL) {
    return { blocked: true, reason: "This is a critical operation. ExecAI never performs it; it's done by an administrator directly, where it can be confirmed and recovered." };
  }
  if (action.externalComms && policy?.allowExternalComms === false) {
    return { blocked: true, reason: "Your organization doesn't let ExecAI prepare external communications." };
  }
  const twoPerson = !!policy?.twoPersonActions?.includes(actionId);
  if (risk >= RISK.HIGH) {
    return { required: true, count: twoPerson ? 2 : 1, reason: reasonFor(action, risk) };
  }
  if (policy?.requireApproval?.includes(actionId)) {
    return { required: true, count: twoPerson ? 2 : 1, reason: "Your organization requires approval for this action." };
  }
  if (risk === RISK.MODERATE && policy?.approveModerate) {
    return { required: true, count: twoPerson ? 2 : 1, reason: "Your organization requires approval for moderate-risk changes." };
  }
  return { required: false };
}

function reasonFor(action, risk) {
  if (action.externalComms) return "It sends communications outside the organization, which can't be undone.";
  if (action.effect === "close") return "It records a commercial outcome.";
  if (action.section === "workspace") return "It changes who has access to the organization.";
  return `It is a ${RISK_LABEL[risk]}-risk operation.`;
}
