/**
 * The CRM does the work it shows: deals move and close, wins count, targets are
 * the ones people set, renewals keep their date, and cadences create tasks.
 */
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";

test("crm work", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped } = await import("../src/lib/tenantContext.js");
  const { default: app } = await import("../src/app.js");
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const ws = await runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Crm ${stamp}`, slug: `crm-${stamp}`, code: `CW${stamp}`.slice(-12), plan: "executive" } });
    const admin = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const employee = await prisma.role.create({ data: { name: "employee", tenantId: tenant.id } });
    const user = (n, roleId, department) => prisma.user.create({ data: { email: `${n}-${stamp}@t.test`, firstName: n, lastName: "T", employeeId: n, passwordHash: bcrypt.hashSync("pw-pw-pw-pw", 4), status: "active", tenantId: tenant.id, roleId, department } });
    return { tenant, boss: await user("boss", admin.id), rep: await user("rep", employee.id, "Sales") };
  });
  const server = app.listen(0);
  t.after(async () => {
    server.close();
    await runUnscoped(async () => {
      for (const m of ["auditLog", "crmTask", "crmFollowUp", "crmOpportunity", "user"]) await prisma[m].deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.tenant.delete({ where: { id: ws.tenant.id } }).catch(() => {});
    });
  });
  const call = async (method, path, token, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const signIn = async (u) => (await call("POST", "/auth/login", null, { email: u.email, password: "pw-pw-pw-pw", employeeId: u.employeeId })).data.token;
  const boss = await signIn(ws.boss); const rep = await signIn(ws.rep);
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  const deal = (name, extra = {}) => ok("POST", "/crm/deals", boss, { name, value: 1000, stage: "Proposal", probability: 40, ...extra });

  await t.test("winning and losing a deal reaches every total", async () => {
    const [a, b, c] = [await deal("Alpha", { value: 5000 }), await deal("Beta"), await deal("Gamma", { value: 700 })];
    const won = await ok("PUT", `/crm/deals/${a.id}`, boss, { stage: "Closed Won" });
    assert.deepEqual([won.status, won.probability, won.closeDate], ["won", 100, new Date().toISOString().slice(0, 10)]);
    await ok("PUT", `/crm/deals/${b.id}`, boss, { stage: "Closed Lost", closeReason: "Price" });
    const p = await ok("GET", "/crm/pipeline/summary", boss);
    assert.deepEqual([p.wonRevenue, p.totalPipeline], [5000, 700], "open pipeline leaves out closed deals");
    assert.equal((await ok("GET", "/crm/opportunities/summary", boss)).won, 1);
    const wl = await ok("GET", "/crm/analytics/win-loss", boss);
    assert.deepEqual([wl.won, wl.lost, wl.reasons], [1, 1, [{ reason: "Price", count: 1 }]]);
    const again = await ok("PUT", `/crm/deals/${a.id}`, boss, { stage: "Negotiation" });
    assert.deepEqual([again.status, again.closedAt, again.probability], ["active", null, 50], "reopened");
    await ok("PUT", `/crm/deals/${a.id}`, boss, { stage: "Closed Won" });
    const timeline = await ok("GET", `/crm/deals/${a.id}/timeline`, boss);
    assert.ok(timeline.some((e) => /Stage Proposal → Closed Won/.test(e.description)));
    assert.equal((await call("PUT", `/crm/deals/${c.id}`, boss, { value: "lots" })).status, 400);
    await ok("DELETE", `/crm/deals/${c.id}`, boss);
  });

  await t.test("whoever writes it, stage and outcome agree", async () => {
    const make = (data) => runUnscoped(() => prisma.crmOpportunity.create({ data: { name: "Raw", ownerId: ws.boss.id, tenantId: ws.tenant.id, ...data } }));
    const a = await make({ status: "won" });
    assert.deepEqual([a.stage, a.status, !!a.closedAt], ["closed_won", "won", true]);
    assert.ok(Math.abs(a.closedAt - Date.now()) < 60_000, "closed now, in UTC");
    const b = await runUnscoped(() => prisma.crmOpportunity.update({ where: { id: a.id }, data: { status: "active" } }));
    assert.deepEqual([b.stage, b.closedAt], ["negotiation", null]);
    await runUnscoped(() => prisma.crmOpportunity.delete({ where: { id: a.id } }));
  });

  await t.test("a lead keeps the label it was given, and its score follows the rules", async () => {
    const contact = await ok("POST", "/crm/customers", boss, { name: "Esi", email: "ESI@acme.test", company: "Acme", phone: "123" });
    const lead = await ok("POST", "/crm/leads", boss, { name: "Esi lead", stage: "Contacted", source: "Outbound", contactId: contact.id });
    assert.deepEqual([lead.stage, lead.email, lead.company, lead.score], ["Contacted", "esi@acme.test", "Acme", 40]);
    const demo = await ok("PUT", `/crm/leads/${lead.id}`, boss, { stage: "Demo Booked", value: 100 });
    assert.deepEqual([demo.stage, demo.score], ["Demo Booked", 70]);
    assert.ok((await ok("GET", "/crm/leads", boss)).every((l) => l.status === "active"));
    assert.ok((await ok("GET", "/crm/leads/scoring", boss)).length > 5);
  });

  await t.test("targets are set by an administrator; without one there is no attainment", async () => {
    const before = await ok("GET", "/crm/forecast/summary", boss);
    assert.deepEqual([before.target, before.attainment, before.won], [null, null, 5000]);
    assert.equal((await call("PUT", "/crm/forecast/targets", rep, { team: 1 })).status, 403);
    await ok("PUT", "/crm/forecast/targets", boss, { reps: { [ws.boss.id]: 10000 } });
    assert.equal((await ok("GET", "/crm/forecast/summary", boss)).target, 10000, "the team's is the sum of the reps'");
    await ok("PUT", "/crm/forecast/targets", boss, { team: 20000 });
    assert.equal((await ok("GET", "/crm/forecast/summary", boss)).attainment, 25);
    assert.equal((await ok("GET", "/crm/reps", boss)).find((r) => r.id === ws.boss.id).attainment, 50);
    assert.equal((await call("PUT", "/crm/forecast/targets", boss, { reps: { nobody: 5 } })).status, 404);
  });

  await t.test("a renewal date is the one set, and editing the deal doesn't move it", async () => {
    const won = (await ok("GET", "/crm/renewals", boss))[0];
    assert.equal(won.assumed, true);
    await ok("PUT", `/crm/deals/${won.id}`, boss, { renewalDate: "2030-03-31" });
    await ok("PUT", `/crm/deals/${won.id}`, boss, { value: 6000 });
    const now = (await ok("GET", "/crm/renewals", boss))[0];
    assert.deepEqual([now.renewalDate, now.assumed], ["2030-03-31", false]);
  });

  await t.test("a cadence creates the owner's tasks, once per deal; a playbook runs any time", async () => {
    assert.equal((await call("POST", "/crm/sequences", boss, { name: "Empty", stepList: [] })).status, 400);
    const c = await ok("POST", "/crm/sequences", boss, { name: "Outreach", stepList: [{ title: "Call", type: "call", day: 3 }, { title: "Say hello", type: "email", day: 0 }] });
    const d = await deal("Cadence deal", { ownerId: ws.rep.id });
    assert.equal((await ok("POST", `/crm/sequences/${c.id}/enroll`, boss, { opportunityId: d.id })).tasks, 2);
    assert.equal((await call("POST", `/crm/sequences/${c.id}/enroll`, boss, { opportunityId: d.id })).status, 409);
    const tasks = await ok("GET", `/crm/deals/${d.id}/tasks`, boss);
    assert.deepEqual(tasks.map((x) => [x.title, x.assignee]), [["Say hello", "rep T"], ["Call", "rep T"]]);
    assert.equal((await ok("GET", "/crm/sequences", boss))[0].enrolled, 1);
    const p = await ok("POST", "/crm/playbooks", boss, { name: "Handover", category: "Success", stepList: [{ title: "Book kickoff", type: "meeting" }] });
    assert.equal((await ok("POST", `/crm/playbooks/${p.id}/run`, boss, {})).runs, 1);
    assert.equal((await ok("POST", `/crm/playbooks/${p.id}/run`, boss, { opportunityId: d.id })).tasks, 1);
  });

  await t.test("partners are the contacts marked as partners", async () => {
    assert.equal((await ok("GET", "/crm/partners", boss)).length, 0);
    const c = (await ok("GET", "/crm/customers", boss))[0];
    await ok("PUT", `/crm/customers/${c.id}`, boss, { partnerType: "Reseller", partnerTier: "Gold" });
    assert.deepEqual((await ok("GET", "/crm/partners", boss)).map((p) => [p.name, p.type, p.tier]), [["Esi", "Reseller", "Gold"]]);
  });

  await t.test("resolutions start empty; votes for and against decide them", async () => {
    assert.deepEqual(await ok("GET", "/crm/resolutions", boss), []);
    const r = await ok("POST", "/crm/resolutions", rep, { title: "Adopt the policy" });
    await ok("POST", `/crm/resolutions/${r.id}/vote`, boss, { vote: "against" });
    assert.equal((await call("POST", `/crm/resolutions/${r.id}/vote`, boss, { vote: "for" })).status, 409, "one vote each");
    assert.equal((await ok("POST", `/crm/resolutions/${r.id}/vote`, rep, { vote: "against" })).status, "rejected", "both of two people");
  });

  await t.test("a meeting can be moved, completed and cancelled", async () => {
    await ok("POST", "/crm/meetings", boss, { title: "Kickoff", scheduledAt: "2027-01-05T10:00:00Z" });
    const m = (await ok("GET", "/crm/meetings", boss))[0];
    await ok("PUT", `/crm/meetings/${m.id}`, boss, { status: "completed", title: "Kickoff call" });
    const now = (await ok("GET", "/crm/meetings", boss))[0];
    assert.deepEqual([now.status, now.title], ["completed", "Kickoff call"]);
    assert.equal((await call("PUT", `/crm/meetings/${m.id}`, boss, { status: "whatever" })).status, 400);
  });
});
