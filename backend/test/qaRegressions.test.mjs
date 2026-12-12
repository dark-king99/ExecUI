/**
 * Regressions from the December 2026 QA pass. Each test names the reported
 * symptom and checks the behaviour that fixes it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { httpError } from "../src/lib/errors.js";
import { awaitingAnswer } from "../src/modules/assistant/assistant.service.js";
import { describeWritableFields } from "../src/modules/assistant/assistant.policy.js";

const HAS_DB = !!process.env.DATABASE_URL;

test("raw database errors never reach the user, and duplicates are 409 not 500", () => {
  const dup = Object.assign(new Error("Invalid `prisma.user.create()` invocation: Unique constraint failed on the fields: (`email`)"), { code: "P2002", meta: { target: ["email"] } });
  assert.deepEqual(httpError(dup), { status: 409, message: "That email address is already in use." });
  const unexpected = new Error("Invalid `prisma.foo.findMany()` invocation: column x does not exist");
  assert.equal(httpError(unexpected).status, 500);
  assert.doesNotMatch(httpError(unexpected).message, /prisma|column/i);
  const intentional = Object.assign(new Error("Email verification isn't set up on this server"), { status: 503 });
  assert.deepEqual(httpError(intentional), { status: 503, message: "Email verification isn't set up on this server" });
  assert.equal(httpError(Object.assign(new Error("x"), { code: "P2025" })).status, 404);
});

test("ExecAI: a run that only asks a question isn't 'completed'", () => {
  assert.equal(awaitingAnswer([], "Which contact should the task be for?"), true);
  assert.equal(awaitingAnswer([], "What's the due date? **"), true);
  assert.equal(awaitingAnswer([], "NEEDS_USER_INPUT: Provide a title."), true);
  assert.equal(awaitingAnswer([], "You have 3 open tasks."), false);
  assert.equal(awaitingAnswer([{ status: "completed" }], "Done. Anything else?"), false, "a run that did something is judged by its steps");
});

test("ExecAI: the create tool tells the model which task fields exist and which are required", () => {
  const d = describeWritableFields(["tasks"]);
  assert.match(d, /tasks: title\* \(string\)/);
  assert.match(d, /due_date \(date, YYYY-MM-DD\)/);
  assert.match(d, /userId \(user id; omit for yourself\)/);
});

test("QA regressions against the database", { skip: !HAS_DB && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped, runWithTenant } = await import("../src/lib/tenantContext.js");
  const crm = await import("../src/modules/crm/crm.service.js");
  const { runReport } = await import("../src/modules/analytics/reports.engine.js");
  const { DATASETS } = await import("../src/modules/analytics/reports.datasets.js");
  const { default: app } = await import("../src/app.js");
  const jwt = (await import("jsonwebtoken")).default;

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ws = await runUnscoped(async () => {
    const mk = (x) => prisma.tenant.create({ data: { name: `QA ${x} ${stamp}`, slug: `qa-${x}-${stamp}`, code: `QA${x}${stamp}`.slice(0, 12), plan: "executive" } });
    const tenant = await mk("a"), other = await mk("b");
    const role = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    await prisma.role.create({ data: { name: "employee", tenantId: tenant.id } });
    const orole = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: other.id } });
    const admin = await prisma.user.create({ data: { email: `qa-${stamp}@t.test`, firstName: "Ama", lastName: "Admin", passwordHash: "x", tenantId: tenant.id, roleId: role.id } });
    const outsider = await prisma.user.create({ data: { email: `qa-o-${stamp}@t.test`, firstName: "Oz", lastName: "Other", passwordHash: "x", tenantId: other.id, roleId: orole.id } });
    return { tenant, other, admin, outsider };
  });
  const tenantId = ws.tenant.id;
  const inT = (fn) => runWithTenant({ tenantId, userId: ws.admin.id, role: "enterprise_admin" }, fn);
  t.after(() => runUnscoped(async () => {
    for (const id of [ws.tenant.id, ws.other.id]) {
      for (const m of ["crmTask", "bizTask", "bizProject", "crmOpportunity", "auditLog", "contact", "emailLog"]) await prisma[m].deleteMany({ where: { tenantId: id } }).catch(() => {});
      await prisma.user.deleteMany({ where: { tenantId: id } });
      await prisma.role.deleteMany({ where: { tenantId: id } });
      await prisma.tenant.delete({ where: { id } }).catch(() => {});
    }
  }));

  await t.test("tenant scope applies to a query returned (not awaited) from the scoped block", async () => {
    // Prisma queries are lazy; these helpers used to hand back unstarted queries
    // that then ran under the caller's context instead of the one requested.
    const other = await runWithTenant({ tenantId }, () => runUnscoped(() => prisma.user.count({ where: { id: ws.outsider.id } })));
    assert.equal(other, 1, "runUnscoped really is unscoped inside a request");
    const mine = await runUnscoped(() => runWithTenant({ tenantId }, () => prisma.user.count({ where: { id: ws.outsider.id } })));
    assert.equal(mine, 0, "runWithTenant really filters, even from an unscoped caller (workers)");
  });

  await t.test("leads only appear under the contact they're linked to", async () => {
    const contact = await inT(() => prisma.contact.create({ data: { tenantId, name: "Test Contact", email: `c-${stamp}@t.test`, key: `qa-${stamp}` } }));
    await inT(() => crm.createLead(tenantId, { name: "Test Lead 1", ownerId: ws.admin.id }));
    await inT(() => crm.createLead(tenantId, { name: "Test Lead 2", ownerId: ws.admin.id }));
    assert.deepEqual(await inT(() => crm.getAccountDeals(tenantId, contact.id)), [], "a shared first word no longer links deals to an account");
    const linked = await inT(() => crm.createLead(tenantId, { name: "Real deal", ownerId: ws.admin.id, contactId: contact.id }));
    const deals = await inT(() => crm.getAccountDeals(tenantId, contact.id));
    assert.deepEqual(deals.map((d) => d.id), [linked.id]);
    assert.equal(deals[0].account, "Test Contact");
    const accounts = await inT(() => crm.listAccounts(tenantId));
    assert.equal(accounts.find((a) => a.id === contact.id).totalDeals, 1);
    const foreign = await runUnscoped(() => prisma.contact.create({ data: { tenantId: ws.other.id, name: "Theirs", email: `x-${stamp}@t.test`, key: `qa-x-${stamp}` } }));
    await assert.rejects(inT(() => crm.createLead(tenantId, { name: "Sneaky", ownerId: ws.admin.id, contactId: foreign.id })), /doesn't exist/);
  });

  await t.test("the Deal Room shows only that deal's audit trail and tasks", async () => {
    const a = await inT(() => crm.createDeal(tenantId, { name: "Deal A", ownerId: ws.admin.id }, ws.admin.id));
    const b = await inT(() => crm.createDeal(tenantId, { name: "Deal B", ownerId: ws.admin.id }, ws.admin.id));
    await inT(() => crm.updateDeal(tenantId, a.id, { stage: "Proposal", value: 5000 }, ws.admin.id));
    await inT(() => prisma.auditLog.create({ data: { tenantId, userId: ws.admin.id, action: "login", resource: "auth", detail: "unrelated" } }));
    await runUnscoped(() => prisma.auditLog.create({ data: { tenantId: ws.other.id, userId: ws.outsider.id, action: "deal_updated", resource: "deal", resourceId: a.id, detail: "other tenant" } }));
    const audit = await inT(() => crm.getDealAudit(tenantId, a.id));
    assert.deepEqual(audit.map((x) => x.action), ["deal_updated", "deal_created"]);
    assert.match(audit[0].detail, /stage .* → Proposal/);
    assert.equal(audit[0].actor, "Ama Admin");

    await inT(() => crm.createDealTask(tenantId, a.id, { title: "Send proposal" }, ws.admin.id));
    await inT(() => crm.createTask(tenantId, { title: "Unrelated task" }, ws.admin.id));
    assert.deepEqual((await inT(() => crm.getDealTasks(tenantId, a.id))).map((x) => x.title), ["Send proposal"]);
    assert.deepEqual(await inT(() => crm.getDealTasks(tenantId, b.id)), []);
  });

  await t.test("funnel conversion is reached ÷ previous reached, never above 100%", async () => {
    await runUnscoped(() => prisma.crmOpportunity.deleteMany({ where: { tenantId } }));
    await inT(() => crm.createDeal(tenantId, { name: "P", stage: "Prospecting", ownerId: ws.admin.id }));
    await inT(() => crm.createDeal(tenantId, { name: "Q", stage: "Qualification", ownerId: ws.admin.id }));
    const f = await inT(() => crm.getCrmAnalyticsFunnel(tenantId));
    assert.deepEqual(f.map((s) => s.reached), [2, 1, 0, 0, 0]);
    assert.equal(f[1].conversion, 50, "one of two deals got past Prospecting (it used to say 100%)");
    assert.ok(f.every((s) => s.conversion == null || s.conversion <= 100));
  });

  await t.test("Sales Copilot passes the message through to ExecAI", async () => {
    const r = await inT(() => crm.aiChat(tenantId, { message: "how many contacts do I have" }, ws.admin.id, { role: "enterprise_admin", access: { sections: ["crm"] } }));
    assert.equal(typeof r.reply, "string");
    assert.doesNotMatch(r.reply, /Enter a message/);
    await assert.rejects(inT(() => crm.aiChat(tenantId, { message: "   " }, ws.admin.id)), /Enter a message/);
  });

  await t.test("the team-task report shows the assignee's name, not their id", async () => {
    const proj = await inT(() => prisma.bizProject.create({ data: { tenantId, name: "QA project" } }));
    await inT(() => prisma.bizTask.create({ data: { tenantId, title: "Ship it", assignee: ws.admin.id, project_id: proj.id } }));
    const ds = DATASETS.biz_tasks;
    const flat = await inT(() => runReport(ds, { fields: ["title", "assignee"], filters: [], aggregations: [], limit: 50 }));
    assert.equal(flat.rows.find((r) => r.title === "Ship it").assignee, "Ama Admin");
    const grouped = await inT(() => runReport(ds, { fields: [], filters: [], groupBy: "assignee", aggregations: [{ fn: "count" }], limit: 50 }));
    assert.equal(grouped.rows[0].assignee, "Ama Admin");
  });

  await t.test("inviting an existing email is a clear 409, not a 500 with a database error", async () => {
    const server = app.listen(0);
    t.after(() => server.close());
    const token = jwt.sign({ userId: ws.admin.id, tenantId, role: "enterprise_admin", email: ws.admin.email }, process.env.JWT_SECRET);
    const invite = (email) => fetch(`http://127.0.0.1:${server.address().port}/api/users/admin/invite`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email, firstName: "Dup", lastName: "User" }),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const same = await invite(ws.admin.email);
    assert.equal(same.status, 409);
    assert.match(JSON.stringify(same.body), /already exists/);
    assert.doesNotMatch(JSON.stringify(same.body), /prisma|constraint/i);
    const otherTenant = await invite(ws.outsider.email.toUpperCase());
    assert.equal(otherTenant.status, 409, "emails are unique across organizations too");
    assert.doesNotMatch(JSON.stringify(otherTenant.body), /QA b/, "without saying which organization has it");
  });
});
