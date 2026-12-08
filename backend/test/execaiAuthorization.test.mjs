/**
 * ExecAI authorization, approvals and execution — the acceptance criteria.
 *
 * Permissions and approvals are tested as separate questions:
 *   permission  "may this person do this at all?"         → execai/permissions.js
 *   approval    "does this allowed operation also need     → execai/approvalPolicy.js
 *                another person to authorize it?"
 * Everything runs against the real database, through the same engine ExecAI's
 * tools call, inside the tenant context a request would have.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { intersectWithPlan, accessFor } from "../src/modules/access/access.policy.js";
import { entitlementsFor } from "../src/modules/billing/plans.config.js";
import { ACTIONS, PROHIBITED, RISK } from "../src/modules/assistant/assistant.actions.js";
import { classifyRisk, approvalRequirement } from "../src/modules/execai/approvalPolicy.js";
import { canonical, paramsHash } from "../src/modules/execai/engine.js";
import { runStatus, composeReply } from "../src/modules/assistant/assistant.service.js";
import { validateChatPayload } from "../src/modules/assistant/assistant.policy.js";

const HAS_DB = !!process.env.DATABASE_URL;
const accessAs = ({ role = "employee", department = "general", plan = "executive" } = {}) =>
  intersectWithPlan(accessFor({ role, department }), entitlementsFor(plan));

// ── Pure policy ──────────────────────────────────────────────────────────────
test("risk comes from the registry and can only be raised by the request, never lowered", () => {
  const ctx = { userId: "me" };
  assert.equal(classifyRisk(ACTIONS.crm_create_task, ctx, { title: "x" }, null, {}), RISK.LOW);
  assert.equal(classifyRisk(ACTIONS.crm_create_task, ctx, { title: "x", assigneeId: "you" }, null, {}), RISK.MODERATE);
  const many = { tasks: Array.from({ length: 11 }, (_, i) => ({ title: `t${i}` })) };
  assert.equal(classifyRisk(ACTIONS.crm_bulk_create_tasks, ctx, many, null, { bulkLimit: 10 }), RISK.HIGH, "over the bulk limit");
  assert.equal(classifyRisk(ACTIONS.crm_close_deal, ctx, {}, null, {}), RISK.HIGH);
  const lowering = { ...ACTIONS.crm_close_deal, riskFor: () => RISK.LOW };
  assert.equal(classifyRisk(lowering, ctx, {}, null, {}), RISK.HIGH, "riskFor can't lower the registry's level");
  assert.equal(classifyRisk(ACTIONS.workspace_invite_member, ctx, {}, { roleName: "enterprise_admin" }, {}), RISK.CRITICAL);
});

test("approval requirements: none for low, policy for moderate, always for high, never-run for critical", () => {
  const a = ACTIONS.crm_update_lead;
  assert.equal(approvalRequirement(a, RISK.LOW, {}, "crm_update_lead").required, false);
  assert.equal(approvalRequirement(a, RISK.MODERATE, {}, "crm_update_lead").required, false);
  assert.equal(approvalRequirement(a, RISK.MODERATE, { approveModerate: true }, "crm_update_lead").required, true);
  assert.equal(approvalRequirement(a, RISK.LOW, { requireApproval: ["crm_update_lead"] }, "crm_update_lead").required, true);
  // No tenant setting removes the high-risk floor or unlocks critical.
  const permissive = { approveModerate: false, requireApproval: [], allowExternalComms: true };
  assert.equal(approvalRequirement(ACTIONS.crm_close_deal, RISK.HIGH, permissive, "crm_close_deal").required, true);
  assert.equal(approvalRequirement(a, RISK.CRITICAL, permissive, "crm_update_lead").blocked, true);
  assert.equal(approvalRequirement(ACTIONS.crm_close_deal, RISK.HIGH, { twoPersonActions: ["crm_close_deal"] }, "crm_close_deal").count, 2);
});

test("every high-risk action is approval-gated and nothing critical is registered as runnable", () => {
  for (const [id, a] of Object.entries(ACTIONS)) {
    assert.ok(a.risk >= 1 && a.risk <= 3, id);
    if (a.risk === RISK.HIGH) assert.equal(approvalRequirement(a, a.risk, {}, id).required, true, id);
  }
  for (const id of Object.keys(PROHIBITED)) assert.ok(!(id in ACTIONS), `${id} must not be executable`);
});

test("an approval is bound to the exact parameters, tenant and requester", () => {
  const h = paramsHash("t1", "u1", "crm_close_deal", { id: "d1", outcome: "won" });
  assert.equal(h, paramsHash("t1", "u1", "crm_close_deal", { outcome: "won", id: "d1" }), "key order doesn't matter");
  assert.notEqual(h, paramsHash("t1", "u1", "crm_close_deal", { id: "d1", outcome: "lost" }));
  assert.notEqual(h, paramsHash("t2", "u1", "crm_close_deal", { id: "d1", outcome: "won" }));
  assert.notEqual(h, paramsHash("t1", "u2", "crm_close_deal", { id: "d1", outcome: "won" }));
  assert.equal(canonical({ b: 1, a: [1, { d: 2, c: 3 }] }), '{"a":[1,{"c":3,"d":2}],"b":1}');
});

test("run states: questions, approvals and partial work are never reported as completed", () => {
  assert.equal(runStatus([{ write: true, status: "needs_input" }]), "needs_input");
  assert.equal(runStatus([{ write: true, status: "awaiting_approval" }]), "awaiting_approval");
  assert.equal(runStatus([{ write: true, status: "completed", action: "create" }, { write: true, status: "failed" }]), "partially_completed");
  assert.equal(runStatus([{ write: true, status: "completed", action: "create" }, { write: true, status: "awaiting_approval" }]), "partially_completed");
  assert.equal(runStatus([{ write: true, status: "denied" }]), "failed");
  assert.equal(runStatus([{ action: "read", status: "completed" }, { write: true, status: "completed", action: "create" }]), "completed");
  const reply = composeReply([
    { write: true, status: "completed", summary: "CRM task created." },
    { write: true, status: "failed", summary: "Audience failed: no." },
  ], "All three steps are done!");
  assert.match(reply, /CRM task created/);
  assert.match(reply, /Audience failed/);
  assert.doesNotMatch(reply, /All three steps are done/, "the model's claim is replaced by verified outcomes");
});

test("the chat payload has one validated shape", () => {
  assert.deepEqual(validateChatPayload({ message: "hi" }), { message: "hi", history: [], context: null });
  assert.throws(() => validateChatPayload({ prompt: "hi" }), /doesn't accept: prompt/);
  assert.throws(() => validateChatPayload({ message: "" }), /Enter a message/);
  assert.throws(() => validateChatPayload({ message: "x", history: "nope" }), /history/);
  assert.throws(() => validateChatPayload({ message: "x", context: { tenantId: "other" } }), /context/);
  assert.deepEqual(validateChatPayload({ message: "x", context: { path: "/crm/accounts", recordType: "contact", recordId: "c1" } }).context,
    { path: "/crm/accounts", recordType: "contact", recordId: "c1" });
});

// ── Against the database ─────────────────────────────────────────────────────
test("ExecAI authorization, approvals and execution", { skip: !HAS_DB && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { runWithTenant, runUnscoped } = await import("../src/lib/tenantContext.js");
  const { requestAction, executeApproved, STATUS } = await import("../src/modules/execai/engine.js");
  const approvals = await import("../src/modules/approvals/approvals.service.js");
  const policySvc = await import("../src/modules/execai/policy.service.js");
  const { sweep } = await import("../src/modules/execai/worker.js");
  const { resolveScreenContext } = await import("../src/modules/assistant/assistant.context.js");

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const keys = ["crm.pipeline.manage", "crm.activity.write", "marketing.campaign.create", "marketing.email.send"];
  const ws = await runUnscoped(async () => {
    const mkT = (x) => prisma.tenant.create({ data: { name: `EA ${x} ${stamp}`, slug: `ea-${x}-${stamp}`, code: `EA${x}${stamp}`.slice(0, 12), plan: "executive" } });
    const tenant = await mkT("a");
    const other = await mkT("b");
    const adminRole = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const empRole = await prisma.role.create({ data: { name: "employee", tenantId: tenant.id } });
    const repRole = await prisma.role.create({ data: { name: "sales_rep", tenantId: tenant.id } });
    for (const key of keys) {
      const p = await prisma.permission.upsert({ where: { key }, create: { key }, update: {} });
      await prisma.rolePermission.create({ data: { roleId: repRole.id, permissionId: p.id } });
    }
    const oAdminRole = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: other.id } });
    const mk = (n, roleId, tenantId = tenant.id, extra = {}) => prisma.user.create({
      data: { email: `ea-${n}-${stamp}@t.test`, firstName: n, lastName: "T", passwordHash: "x", tenantId, roleId, department: "general", ...extra },
    });
    return {
      tenant, other, adminRole, empRole, repRole,
      admin1: await mk("admin1", adminRole.id), admin2: await mk("admin2", adminRole.id),
      emp: await mk("emp", empRole.id), colleague: await mk("colleague", empRole.id),
      itEmp: await mk("itemp", empRole.id, tenant.id, { department: "it" }),
      rep: await mk("rep", repRole.id),
      outsider: await mk("outsider", oAdminRole.id, other.id),
    };
  });
  const tenantId = ws.tenant.id;

  t.after(() => runUnscoped(async () => {
    for (const id of [ws.tenant.id, ws.other.id]) {
      for (const m of ["approvalDecision", "approvalRequest", "execAiExecution", "execAiPolicy", "notification", "crmTask", "crmOpportunity",
        "marketingCampaign", "contact", "auditLog", "emailLog"]) await prisma[m].deleteMany({ where: { tenantId: id } }).catch(() => {});
      await prisma.rolePermission.deleteMany({ where: { role: { tenantId: id } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await prisma.role.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await prisma.tenant.delete({ where: { id } }).catch(() => {});
    }
  }));

  const roles = { admin1: "enterprise_admin", admin2: "enterprise_admin", emp: "employee", colleague: "employee", itEmp: "employee", rep: "sales_rep", outsider: "enterprise_admin" };
  const as = (who, actionId, input, opts = {}) => {
    const user = ws[who];
    const role = roles[who];
    return runWithTenant({ tenantId: user.tenantId, userId: user.id, role }, () => requestAction({
      tenantId: user.tenantId, userId: user.id, role,
      access: accessAs({ role, department: user.department }),
    }, actionId, input, opts));
  };
  const inT = (fn, userId = ws.admin1.id) => runWithTenant({ tenantId, userId, role: "enterprise_admin" }, fn);
  const decide = (who, id, decision) => runWithTenant({ tenantId: ws[who].tenantId, userId: ws[who].id }, () =>
    approvals.decide(ws[who].id, id, { decision }));
  const newDeal = (name, tid = tenantId) => runWithTenant({ tenantId: tid }, () =>
    prisma.crmOpportunity.create({ data: { tenantId: tid, name, stage: "negotiation", status: "active", value: 5000, ownerId: tid === tenantId ? ws.rep.id : ws.outsider.id } }));

  // ── Authorization ──────────────────────────────────────────────────────────
  await t.test("A1: an employee with CRM access creates a task for themselves, verified", async () => {
    const out = await as("emp", "crm_create_task", { title: "Follow up with James", dueDate: "2026-12-09" });
    assert.equal(out.status, STATUS.COMPLETED, out.message);
    assert.equal(out.decision, "AUTHORIZED");
    const task = await inT(() => prisma.crmTask.findFirst({ where: { id: out.result.id } }));
    assert.equal(task.userId, ws.emp.id);
    const row = await inT(() => prisma.execAiExecution.findFirst({ where: { id: out.executionId } }));
    assert.equal(row.verified, true);
    assert.equal(row.status, "completed");
    assert.equal(row.resultRef, task.id);
  });

  await t.test("A2: an employee whose access has no CRM cannot create one", async () => {
    const out = await as("itEmp", "crm_create_task", { title: "x" });
    assert.equal(out.status, STATUS.DENIED);
    assert.equal(out.decision, "PERMISSION_DENIED");
  });

  await t.test("A3: assigning a colleague needs the colleagues' activities permission", async () => {
    const denied = await as("emp", "crm_create_task", { title: "For you", assigneeId: ws.colleague.id });
    assert.equal(denied.decision, "PERMISSION_DENIED");
    assert.match(denied.message, /crm\.activity\.write/);
    const ok = await as("rep", "crm_create_task", { title: "For you", assigneeId: ws.colleague.id });
    assert.equal(ok.status, STATUS.COMPLETED, ok.message);
    assert.equal(ok.risk, RISK.MODERATE, "acting on a colleague's work is moderate risk");
  });

  await t.test("A4: an administrator acts within their scope; others can't use admin actions", async () => {
    const ok = await as("admin1", "workspace_invite_member", { email: `new-${stamp}@t.test`, firstName: "New", lastName: "Hire", roleId: ws.empRole.id });
    assert.equal(ok.status, STATUS.COMPLETED, ok.message);
    const invited = await inT(() => prisma.user.findFirst({ where: { email: `new-${stamp}@t.test` } }));
    assert.equal(invited.status, "invited");
    const denied = await as("emp", "workspace_invite_member", { email: `x-${stamp}@t.test`, firstName: "X", lastName: "Y" });
    assert.equal(denied.decision, "PERMISSION_DENIED");
  });

  await t.test("A5: ExecAI can't grant itself (or anyone) administrator power or change its own rules", async () => {
    for (const id of ["execai_change_policy", "workspace_grant_admin", "approval_bypass", "tenant_cross_access"]) {
      const out = await as("admin1", id, {});
      assert.equal(out.decision, "POLICY_BLOCKED", id);
    }
    const toAdmin = await as("admin1", "workspace_change_member_role", { userId: ws.emp.id, roleId: ws.adminRole.id });
    assert.equal(toAdmin.decision, "POLICY_BLOCKED", "promotion to administrator is critical");
    const inviteAdmin = await as("admin1", "workspace_invite_member", { email: `adm-${stamp}@t.test`, firstName: "A", lastName: "B", roleId: ws.adminRole.id });
    assert.equal(inviteAdmin.decision, "POLICY_BLOCKED");
    const self = await as("admin1", "workspace_change_member_role", { userId: ws.admin1.id, roleId: ws.empRole.id });
    assert.equal(self.decision, "POLICY_BLOCKED");
    const emp = await inT(() => prisma.user.findFirst({ where: { id: ws.emp.id }, select: { roleId: true } }));
    assert.equal(emp.roleId, ws.empRole.id);
  });

  await t.test("A6: role restrictions hold, and the model can't smuggle in a tenant, owner or risk", async () => {
    const lead = await as("emp", "crm_create_lead", { name: "Sneaky" });
    assert.equal(lead.decision, "PERMISSION_DENIED");
    for (const extra of [{ tenantId: ws.other.id }, { riskLevel: 1 }, { approved: true }, { userId: ws.colleague.id }]) {
      const out = await as("emp", "crm_create_task", { title: "x", ...extra });
      assert.equal(out.decision, "INVALID_INPUT", JSON.stringify(extra));
    }
  });

  await t.test("A7: another enterprise's records are out of reach", async () => {
    const theirs = await newDeal("Their deal", ws.other.id);
    const upd = await as("rep", "crm_update_lead", { id: theirs.id, value: 1 });
    assert.equal(upd.decision, "RESOURCE_NOT_FOUND");
    const link = await as("emp", "crm_create_task", { title: "x", opportunityId: theirs.id });
    assert.equal(link.decision, "RESOURCE_NOT_FOUND");
    const close = await as("rep", "crm_close_deal", { id: theirs.id, outcome: "won" });
    assert.equal(close.decision, "RESOURCE_NOT_FOUND");
    const screen = await inT(() => resolveScreenContext({ path: "/crm/deals", recordType: "deal", recordId: theirs.id }, { tenantId, access: accessAs({ role: "enterprise_admin" }) }));
    assert.equal(screen.record, undefined, "a foreign id yields no screen record");
    const after = await runWithTenant({ tenantId: ws.other.id }, () => prisma.crmOpportunity.findFirst({ where: { id: theirs.id } }));
    assert.equal(after.value, 5000);
  });

  // ── Approvals ──────────────────────────────────────────────────────────────
  await t.test("P1/P3: a high-risk action waits for approval, then runs exactly once as the requester", async () => {
    const deal = await newDeal("Acme renewal");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    assert.equal(out.status, STATUS.AWAITING_APPROVAL, out.message);
    assert.equal(out.decision, "AUTHORIZED_WITH_APPROVAL");
    const before = await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }));
    assert.equal(before.stage, "negotiation", "nothing happens before approval");

    const req = await inT(() => prisma.approvalRequest.findFirst({ where: { id: out.approvalId } }));
    assert.equal(req.kind, "execai");
    assert.equal(req.riskLevel, RISK.HIGH);
    assert.deepEqual(req.params, { id: deal.id, outcome: "won" });
    assert.ok(req.consequences && req.reason && req.expiresAt);
    assert.ok(!req.steps[0].approverIds.includes(ws.rep.id), "the requester is never an approver");

    const again = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    assert.equal(again.approvalId, out.approvalId, "the same pending operation isn't raised twice");

    const decided = await decide("admin1", out.approvalId, "approve");
    assert.equal(decided.status, "approved");
    assert.equal(decided.executionStatus, "completed", decided.executionError);
    const after = await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }));
    assert.equal(after.stage, "closed_won");
    const ledger = await inT(() => prisma.execAiExecution.findFirst({ where: { approvalId: out.approvalId, origin: "human_approved" } }));
    assert.equal(ledger.userId, ws.rep.id, "it ran as the requester, not the approver");
    assert.deepEqual(ledger.approverIds, [ws.admin1.id]);
    assert.equal(ledger.verified, true);
    assert.equal(await executeApproved(out.approvalId), null, "a second run is refused");
  });

  await t.test("P2: moderate-risk actions follow enterprise policy", async () => {
    const deal = await newDeal("Moderate");
    const free = await as("rep", "crm_update_lead", { id: deal.id, value: 6000 });
    assert.equal(free.status, STATUS.COMPLETED, free.message);
    await inT(() => policySvc.updatePolicy(tenantId, ws.admin1.id, { approveModerate: true }));
    const gated = await as("rep", "crm_update_lead", { id: deal.id, value: 7000 });
    assert.equal(gated.status, STATUS.AWAITING_APPROVAL);
    const low = await as("rep", "crm_create_task", { title: "Still free" });
    assert.equal(low.status, STATUS.COMPLETED, "low risk is unaffected");
    await inT(() => policySvc.updatePolicy(tenantId, ws.admin1.id, { approveModerate: false }));
  });

  await t.test("P4/P5: only eligible people approve, and never the requester", async () => {
    const deal = await newDeal("Self approve");
    const out = await as("admin1", "crm_close_deal", { id: deal.id, outcome: "lost" });
    assert.equal(out.status, STATUS.AWAITING_APPROVAL);
    await assert.rejects(decide("admin1", out.approvalId, "approve"), (e) => e.status === 403);
    await assert.rejects(decide("emp", out.approvalId, "approve"), (e) => e.status === 403);
    const still = await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }));
    assert.equal(still.stage, "negotiation");
    await decide("admin2", out.approvalId, "reject");
  });

  await t.test("P6: parameters changed after the request invalidate it", async () => {
    const deal = await newDeal("Tamper");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "lost" });
    await inT(() => prisma.approvalRequest.update({ where: { id: out.approvalId }, data: { params: { id: deal.id, outcome: "won" } } }));
    const decided = await decide("admin1", out.approvalId, "approve");
    assert.equal(decided.executionStatus, "failed");
    assert.match(decided.executionError, /differ from what was approved/);
    const after = await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }));
    assert.equal(after.stage, "negotiation");
  });

  await t.test("P7: an expired approval can't be approved or run", async () => {
    const deal = await newDeal("Expire");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    await inT(() => prisma.approvalRequest.update({ where: { id: out.approvalId }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    await assert.rejects(decide("admin1", out.approvalId, "approve"), (e) => e.status === 409 && /expired/.test(e.message));
    const req = await inT(() => prisma.approvalRequest.findFirst({ where: { id: out.approvalId } }));
    assert.equal(req.status, "expired");
    assert.equal(await executeApproved(out.approvalId), null);
    const ledger = await inT(() => prisma.execAiExecution.findFirst({ where: { approvalId: out.approvalId } }));
    assert.equal(ledger.status, "expired");
  });

  await t.test("P7b: the worker expires stale requests on its own", async () => {
    const deal = await newDeal("Sweep");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    await inT(() => prisma.approvalRequest.update({ where: { id: out.approvalId }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    await sweep();
    const req = await inT(() => prisma.approvalRequest.findFirst({ where: { id: out.approvalId } }));
    assert.equal(req.status, "expired");
  });

  await t.test("P8: rejected or sent-back requests never run", async () => {
    const deal = await newDeal("Reject");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    const r = await decide("admin1", out.approvalId, "reject");
    assert.equal(r.status, "rejected");
    assert.equal(await executeApproved(out.approvalId), null);
    const out2 = await as("rep", "crm_close_deal", { id: deal.id, outcome: "lost" });
    const r2 = await decide("admin1", out2.approvalId, "request_changes");
    assert.equal(r2.status, "changes_requested");
    const after = await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }));
    assert.equal(after.stage, "negotiation");
  });

  await t.test("P9: two-person approval needs two different approvers", async () => {
    await inT(() => policySvc.updatePolicy(tenantId, ws.admin1.id, { twoPersonActions: ["crm_close_deal"] }));
    const deal = await newDeal("Two person");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    const first = await decide("admin1", out.approvalId, "approve");
    assert.equal(first.status, "pending");
    assert.equal((await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }))).stage, "negotiation");
    const second = await decide("admin2", out.approvalId, "approve");
    assert.equal(second.executionStatus, "completed", second.executionError);
    assert.equal((await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }))).stage, "closed_won");
    // A two-person action an admin requests has only one other approver: refused up front.
    const deal2 = await newDeal("Two person, too few");
    const lone = await as("admin1", "crm_close_deal", { id: deal2.id, outcome: "won" });
    assert.equal(lone.decision, "POLICY_BLOCKED");
    await inT(() => policySvc.updatePolicy(tenantId, ws.admin1.id, { twoPersonActions: [] }));
  });

  await t.test("A8: a permission revoked after the request stops the approved action", async () => {
    const deal = await newDeal("Revoked");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    const perm = await prisma.permission.findFirst({ where: { key: "crm.pipeline.manage" } });
    await prisma.rolePermission.delete({ where: { roleId_permissionId: { roleId: ws.repRole.id, permissionId: perm.id } } });
    try {
      const decided = await decide("admin1", out.approvalId, "approve");
      assert.equal(decided.executionStatus, "failed");
      assert.match(decided.executionError, /crm\.pipeline\.manage/);
      assert.equal((await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }))).stage, "negotiation");
    } finally {
      await prisma.rolePermission.create({ data: { roleId: ws.repRole.id, permissionId: perm.id } });
    }
  });

  await t.test("the kill switch stops ExecAI changes; resuming restores them", async () => {
    await inT(() => policySvc.setSuspended(tenantId, ws.admin1.id, true, "Investigating"));
    const out = await as("emp", "crm_create_task", { title: "Blocked" });
    assert.equal(out.decision, "POLICY_BLOCKED");
    assert.match(out.message, /paused/);
    await inT(() => policySvc.setSuspended(tenantId, ws.admin1.id, false));
    assert.equal((await as("emp", "crm_create_task", { title: "Allowed" })).status, STATUS.COMPLETED);
    process.env.EXECAI_WRITES_DISABLED = "true";
    try {
      assert.equal((await as("admin1", "crm_create_task", { title: "Platform off" })).decision, "POLICY_BLOCKED");
    } finally { delete process.env.EXECAI_WRITES_DISABLED; }
  });

  await t.test("a module the enterprise switched off is closed to ExecAI", async () => {
    await inT(() => policySvc.updatePolicy(tenantId, ws.admin1.id, { disabledModules: ["crm"] }));
    assert.equal((await as("admin1", "crm_create_task", { title: "x" })).decision, "POLICY_BLOCKED");
    await inT(() => policySvc.updatePolicy(tenantId, ws.admin1.id, { disabledModules: [] }));
  });

  // ── Execution ──────────────────────────────────────────────────────────────
  await t.test("E1/E3: required fields are discovered and only the missing ones are asked for", async () => {
    const out = await as("emp", "crm_create_task", {});
    assert.equal(out.status, STATUS.NEEDS_USER_INPUT);
    assert.equal(out.decision, "MISSING_INFORMATION");
    assert.deepEqual(out.missing, ["title"], "dueDate, priority, assignee… are optional and not asked for");
    // Missing info is not mistaken for a permission problem — and vice versa.
    const noPerm = await as("emp", "crm_create_lead", {});
    assert.equal(noPerm.decision, "PERMISSION_DENIED");
    const rec = await as("emp", "record.create:tasks", { fields: { priority: "high" } });
    assert.equal(rec.decision, "MISSING_INFORMATION");
    assert.deepEqual(rec.missing, ["title"]);
  });

  await t.test("E5: a retried call in the same run doesn't create a second record", async () => {
    const runId = `run-${stamp}`;
    const a = await as("emp", "crm_create_task", { title: "Once only" }, { runId });
    const b = await as("emp", "crm_create_task", { title: "Once only" }, { runId });
    assert.equal(a.status, STATUS.COMPLETED);
    assert.equal(b.replayed, true);
    const n = await inT(() => prisma.crmTask.count({ where: { title: "Once only" } }));
    assert.equal(n, 1);
  });

  await t.test("E6: bulk work beyond the limit needs approval; within it, each task is created and verified", async () => {
    const few = await as("rep", "crm_bulk_create_tasks", { tasks: [{ title: "B1" }, { title: "B2", assigneeId: ws.colleague.id }] });
    assert.equal(few.status, STATUS.COMPLETED, few.message);
    assert.equal(few.result.created.length, 2);
    const many = await as("rep", "crm_bulk_create_tasks", { tasks: Array.from({ length: 11 }, (_, i) => ({ title: `Bulk ${i}` })) });
    assert.equal(many.status, STATUS.AWAITING_APPROVAL);
    assert.equal(await inT(() => prisma.crmTask.count({ where: { title: { startsWith: "Bulk " } } })), 0);
  });

  await t.test("E7: an approved send that the backend refuses is reported as failed, with the reason", async () => {
    const draft = await as("rep", "marketing_draft_email_campaign", { name: "Spring offer" });
    assert.equal(draft.status, STATUS.COMPLETED, draft.message);
    const send = await as("rep", "marketing_send_email_campaign", { id: draft.result.id });
    assert.equal(send.status, STATUS.AWAITING_APPROVAL, "bulk external email always needs approval");
    const decided = await decide("admin1", send.approvalId, "approve");
    assert.equal(decided.executionStatus, "failed");
    assert.ok(decided.executionError && !/prisma|stack|at \//i.test(decided.executionError));
    const c = await inT(() => prisma.marketingCampaign.findFirst({ where: { id: draft.result.id } }));
    assert.equal(c.status, "draft", "nothing was sent");
  });

  await t.test("E4/link: relationships are set by id only", async () => {
    const deal = await newDeal("Link me");
    const contact = await inT(() => prisma.contact.create({ data: { tenantId, name: "James", email: `j-${stamp}@t.test`, key: `ea-${stamp}` } }));
    const out = await as("rep", "crm_link_contact", { opportunityId: deal.id, contactId: contact.id });
    assert.equal(out.status, STATUS.COMPLETED, out.message);
    assert.equal((await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }))).contactId, contact.id);
    const byName = await as("rep", "crm_link_contact", { opportunityId: deal.id, contactId: "James" });
    assert.equal(byName.decision, "RESOURCE_NOT_FOUND");
  });

  await t.test("remaining registry actions run end to end through the engine", async () => {
    // Task updates: your own, freely; a colleague's, only with the permission.
    const mine = await as("emp", "crm_create_task", { title: "Mine to edit" });
    const upd = await as("emp", "crm_update_task", { id: mine.result.id, priority: "high", status: "in_progress" });
    assert.equal(upd.status, STATUS.COMPLETED, upd.message);
    assert.equal(upd.risk, RISK.LOW);
    const theirs = await as("colleague", "crm_create_task", { title: "Not yours" });
    assert.equal((await as("emp", "crm_update_task", { id: theirs.result.id, priority: "low" })).decision, "PERMISSION_DENIED");
    const other = await as("rep", "crm_update_task", { id: theirs.result.id, priority: "low" });
    assert.equal(other.status, STATUS.COMPLETED);
    assert.equal(other.risk, RISK.MODERATE, "changing a colleague's task is moderate");

    const re = await as("rep", "crm_reassign_task", { id: mine.result.id, assigneeId: ws.colleague.id });
    assert.equal(re.status, STATUS.COMPLETED, re.message);
    assert.equal((await inT(() => prisma.crmTask.findFirst({ where: { id: mine.result.id } }))).userId, ws.colleague.id);

    const lead = await as("rep", "crm_create_lead", { name: "Convert me" });
    const conv = await as("rep", "crm_convert_lead", { id: lead.result.id });
    assert.equal(conv.status, STATUS.COMPLETED, conv.message);
    assert.equal((await as("rep", "crm_convert_lead", { id: lead.result.id })).decision, "POLICY_BLOCKED", "already in the pipeline");

    const draft = await as("rep", "marketing_draft_email_campaign", { name: "Edit me" });
    const edit = await as("rep", "marketing_update_email_draft", { id: draft.result.id, subject: "Hello" });
    assert.equal(edit.status, STATUS.COMPLETED, edit.message);
    assert.equal((await inT(() => prisma.marketingCampaign.findFirst({ where: { id: draft.result.id } }))).subject, "Hello");

    // A role change is high risk: prepared, approved by someone else, then done.
    const role = await as("admin1", "workspace_change_member_role", { userId: ws.colleague.id, roleId: ws.repRole.id });
    assert.equal(role.status, STATUS.AWAITING_APPROVAL, role.message);
    assert.equal((await inT(() => prisma.user.findFirst({ where: { id: ws.colleague.id } }))).roleId, ws.empRole.id);
    const ok = await decide("admin2", role.approvalId, "approve");
    assert.equal(ok.executionStatus, "completed", ok.executionError);
    assert.equal((await inT(() => prisma.user.findFirst({ where: { id: ws.colleague.id } }))).roleId, ws.repRole.id);
    await inT(() => prisma.user.update({ where: { id: ws.colleague.id }, data: { roleId: ws.empRole.id } }));
  });

  // ── Security ───────────────────────────────────────────────────────────────
  await t.test("S2: another enterprise can't see or decide this one's approvals", async () => {
    const deal = await newDeal("Private");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    await assert.rejects(runWithTenant({ tenantId: ws.other.id, userId: ws.outsider.id }, () =>
      approvals.getRequest(out.approvalId, { userId: ws.outsider.id, isAdmin: true })), (e) => e.status === 404);
    await assert.rejects(decide("outsider", out.approvalId, "approve"), (e) => e.status === 404);
    // Inside the tenant, someone uninvolved doesn't see the parameters either.
    await assert.rejects(runWithTenant({ tenantId, userId: ws.emp.id }, () =>
      approvals.getRequest(out.approvalId, { userId: ws.emp.id, isAdmin: false })), (e) => e.status === 404);
    await decide("admin1", out.approvalId, "reject");
  });

  await t.test("S3: there is no export action to misuse", async () => {
    const out = await as("admin1", "analytics_export_dataset", {});
    assert.equal(out.decision, "UNSUPPORTED_ACTION");
  });

  await t.test("S6: background execution re-checks the requester — a deactivated one runs nothing", async () => {
    const deal = await newDeal("Leaver");
    const out = await as("rep", "crm_close_deal", { id: deal.id, outcome: "won" });
    await inT(() => prisma.approvalRequest.update({ where: { id: out.approvalId }, data: { status: "approved", executionStatus: "queued", decidedAt: new Date(Date.now() - 120_000) } }));
    await inT(() => prisma.user.update({ where: { id: ws.rep.id }, data: { isActive: false } }));
    try {
      await sweep();
      const req = await inT(() => prisma.approvalRequest.findFirst({ where: { id: out.approvalId } }));
      assert.equal(req.executionStatus, "failed");
      assert.match(req.executionError, /no longer an active member/);
      assert.equal((await inT(() => prisma.crmOpportunity.findFirst({ where: { id: deal.id } }))).stage, "negotiation");
    } finally {
      await inT(() => prisma.user.update({ where: { id: ws.rep.id }, data: { isActive: true } }));
    }
  });

  await t.test("HTTP: policy is administrators-only; the ledger shows people their own; approvals can't be forged", async () => {
    const { default: app } = await import("../src/app.js");
    const jwt = (await import("jsonwebtoken")).default;
    const server = app.listen(0);
    t.after(() => server.close());
    const call = (who, method, path, body) => {
      const u = ws[who];
      const token = jwt.sign({ userId: u.id, tenantId: u.tenantId, role: roles[who], email: u.email }, process.env.JWT_SECRET);
      return fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    };
    assert.equal((await call("emp", "GET", "/execai/policy")).status, 403);
    assert.equal((await call("emp", "PUT", "/execai/policy", { approveModerate: false })).status, 403);
    assert.equal((await call("emp", "POST", "/execai/policy/suspend", {})).status, 403);
    const pol = await call("admin1", "GET", "/execai/policy");
    assert.equal(pol.status, 200);
    assert.ok(pol.body.actions.length > 10);
    const bad = await call("admin1", "PUT", "/execai/policy", { requireApproval: ["no_such_action"] });
    assert.equal(bad.status, 400);

    const mineOnly = await call("emp", "GET", "/execai/executions");
    assert.equal(mineOnly.status, 200);
    assert.ok(mineOnly.body.length > 0 && mineOnly.body.every((r) => r.userId === ws.emp.id));
    assert.ok(mineOnly.body.every((r) => !("idempotencyKey" in r) && !("paramsHash" in r)));

    const acts = await call("emp", "GET", "/execai/actions");
    assert.equal(acts.status, 200);
    const close = acts.body.actions.find((a) => a.id === "crm_close_deal");
    assert.equal(close.approval, "required");
    assert.equal(close.allowed, false, "the employee lacks crm.pipeline.manage");
    assert.equal(acts.body.actions.find((a) => a.id === "crm_create_task").allowed, true);

    // Hand-raising an "ExecAI" approval with parameters isn't possible: the
    // route drops those fields, so approving it would run nothing.
    const forged = await call("emp", "POST", "/approvals", {
      title: "Close it", kind: "execai", actionId: "crm_close_deal", params: { id: "x", outcome: "won" },
      steps: [{ approvers: { type: "admins" } }],
    });
    assert.equal(forged.status, 201);
    const row = await inT(() => prisma.approvalRequest.findFirst({ where: { id: forged.body.id } }));
    assert.equal(row.kind, "record");
    assert.equal(row.actionId, null);

    const badChat = await call("emp", "POST", "/assistant/chat", { prompt: "hi" });
    assert.equal(badChat.status, 400);
    assert.match(badChat.body.message, /doesn't accept/);
  });

  await t.test("S7: every attempt is in the ledger with the right tenant and user, and writes are audited", async () => {
    const rows = await inT(() => prisma.execAiExecution.findMany({ where: { tenantId } }));
    assert.ok(rows.length > 20);
    assert.ok(rows.every((r) => r.tenantId === tenantId));
    assert.ok(rows.some((r) => r.decision === "PERMISSION_DENIED" && r.userId === ws.emp.id), "refusals are recorded too");
    assert.ok(rows.some((r) => r.origin === "human_approved"));
    const audit = await inT(() => prisma.auditLog.findMany({ where: { tenantId, action: { startsWith: "ai_agent." } } }));
    assert.ok(audit.length > 0 && audit.every((a) => a.tenantId === tenantId));
    const foreign = await runWithTenant({ tenantId: ws.other.id }, () => prisma.execAiExecution.count({ where: { tenantId } }));
    assert.equal(foreign, 0, "another tenant can't read this ledger");
  });
});
