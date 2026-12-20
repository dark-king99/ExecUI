/** Service checks, the alert email, network documents and policy checks. */
import test from "node:test";
import assert from "node:assert/strict";

test("network services, documents and policies", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped, runWithTenant } = await import("../src/lib/tenantContext.js");
  const watch = await import("../src/modules/network/network.watch.js");
  const library = await import("../src/modules/network/network.library.js");
  const { announceAlert, flushAlertEmail } = await import("../src/modules/network/network.announce.js");

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const make = (n) => runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Svc${n} ${stamp}`, slug: `svc${n}-${stamp}`, code: `S${n}${stamp.slice(-10)}`, plan: "executive" } });
    const role = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const user = await prisma.user.create({ data: { email: `svc${n}-${stamp}@t.test`, firstName: "Sia", lastName: "Test", passwordHash: "x", tenantId: tenant.id, roleId: role.id } });
    return { id: tenant.id, userId: user.id, run: (fn) => runWithTenant({ tenantId: tenant.id }, fn) };
  });
  const a = await make(1), b = await make(2);
  t.after(() => runUnscoped(async () => {
    const where = { tenantId: { in: [a.id, b.id] } };
    for (const m of ["networkServiceDay", "networkService", "networkDoc", "networkAlert", "networkSettings", "networkDevice", "networkConnection", "user", "role"]) await prisma[m].deleteMany({ where });
    await prisma.tenant.deleteMany({ where: { id: where.tenantId } });
  }));

  const service = await a.run(() => prisma.networkService.create({ data: { tenantId: a.id, name: "Portal", url: "https://portal.example.test/", target: 99 } }));
  const alerts = (status) => runUnscoped(() => prisma.networkAlert.findMany({ where: { tenantId: a.id, kind: { contains: service.id }, status } }));
  let now = Date.now();
  const check = (result) => { now += 6 * 60_000; return watch.runServiceChecks({ now: new Date(now), tenantId: a.id, ask: async () => ({ ok: true, latencyMs: 100, error: null, certExpiresAt: null, ...result }) }); };
  const one = async () => (await a.run(() => watch.listServices(a.id)))[0];

  await t.test("nothing is claimed before the first check", async () => {
    const s = await one();
    assert.equal(s.state, "waiting");
    assert.equal(s.availability, null);
  });

  await t.test("two failures in a row raise one alert, and an answer closes it", async () => {
    assert.equal((await check()).checked, 1);
    assert.equal((await one()).state, "up");
    await check({ ok: false, error: "The connection was refused" });
    assert.equal((await alerts("open")).length, 0, "one failure can be a blip");
    await check({ ok: false, error: "The connection was refused" });
    await check({ ok: false, error: "The connection was refused" });
    assert.equal((await alerts("open")).length, 1);
    assert.equal((await one()).state, "down");
    await check();
    assert.equal((await alerts("open")).length, 0);
    const s = await one();
    assert.deepEqual([s.checks, s.failed, s.availability, s.latencyMs, s.state, s.budgetLeft], [5, 3, 40, 100, "below target", 0]);
  });

  await t.test("a service isn't checked again before five minutes", async () => {
    const again = await watch.runServiceChecks({ now: new Date(now + 60_000), tenantId: a.id, ask: () => assert.fail("too early") });
    assert.equal(again.checked, 0);
  });

  await t.test("a certificate about to expire raises a warning, and renewal closes it", async () => {
    await check({ certExpiresAt: new Date(now + 5 * 86_400_000) });
    const [alert] = await alerts("open");
    assert.match(alert.title, /certificate of Portal expires in/);
    await check({ certExpiresAt: new Date(now + 90 * 86_400_000) });
    assert.equal((await alerts("open")).length, 0);
  });

  await t.test("only public https addresses are accepted", async () => {
    for (const url of ["http://example.com", "https://127.0.0.1/", "https://localhost/", "nonsense"]) {
      await assert.rejects(a.run(() => watch.createService(a.id, { name: "X", url })), undefined, url);
    }
    await assert.rejects(a.run(() => watch.createService(a.id, { name: " ", url: "https://example.com" })), /name/);
    assert.equal((await watch.probe("https://127.0.0.1/")).ok, false);
  });

  await t.test("a new address starts a new record", async () => {
    const s = await a.run(() => watch.updateService(a.id, service.id, { url: "https://new.example.test/" }));
    assert.deepEqual([s.state, s.checks, s.availability], ["waiting", 0, null]);
  });

  await t.test("another organization can't see or change it", async () => {
    assert.deepEqual(await b.run(() => watch.listServices(b.id)), []);
    await assert.rejects(b.run(() => watch.updateService(b.id, service.id, { name: "Mine" })), /not found/);
    await assert.rejects(b.run(() => watch.deleteService(b.id, service.id)), /not found/);
  });

  await t.test("alerts raised together go out as one email, to the saved address", async () => {
    const sent = [];
    const send = async (m) => { sent.push(m); return { sent: true }; };
    await flushAlertEmail(a.id, send); // what the checks above raised: no address saved, so nothing is sent
    assert.equal(sent.length, 0);
    await a.run(() => prisma.networkSettings.create({ data: { tenantId: a.id, alertEmail: "noc@t.test" } }));
    announceAlert(a.id, { severity: "critical", title: "Core <b>switch</b> is down", text: "No answer" });
    announceAlert(a.id, { severity: "warning", title: "High CPU", text: "95%" });
    await flushAlertEmail(a.id, send);
    await flushAlertEmail(a.id, send);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "noc@t.test");
    assert.match(sent[0].subject, /^2 new network alerts/);
    assert.ok(sent[0].html.includes("Core &lt;b&gt;switch&lt;/b&gt; is down"), "names are escaped");
    assert.match(sent[0].text, /High CPU/);
  });

  await t.test("documents: written, edited, kept apart, with one page from the inventory", async () => {
    const doc = await a.run(() => library.createDoc(a.id, a.userId, { title: "Outage steps", body: "Call the provider", category: "Runbook" }));
    assert.equal(doc.author, "Sia Test");
    await a.run(() => library.updateDoc(a.id, a.userId, doc.id, { body: "Call the provider first" }));
    await assert.rejects(a.run(() => library.createDoc(a.id, a.userId, { title: "", body: "x" })), /title/);
    await assert.rejects(b.run(() => library.updateDoc(b.id, b.userId, doc.id, { body: "x" })), /not found/);
    assert.equal((await a.run(() => library.listDocs(a.id))).docs.length, 1, "no inventory, so no generated page");
    await a.run(() => prisma.networkDevice.create({ data: { tenantId: a.id, hostname: "core-sw", ip_address: "10.0.0.2", device_type: "switch", source: "collector", status: "up", lastSeenAt: new Date() } }));
    await a.run(() => prisma.networkConnection.create({ data: { tenantId: a.id, name: "Primary Fiber", provider: "Orange" } }));
    const { docs } = await a.run(() => library.listDocs(a.id));
    assert.equal(docs[0].generated, true);
    assert.match(docs[0].body, /Primary Fiber, Orange, up/);
    assert.match(docs[0].body, /core-sw, 10\.0\.0\.2/);
    assert.equal(docs[1].body, "Call the provider first");
    await a.run(() => library.deleteDoc(a.id, doc.id));
  });

  await t.test("policies name what fails, and claim nothing without data", async () => {
    const empty = await b.run(() => library.listPolicies(b.id));
    assert.ok(empty.every((p) => p.status === "none"), JSON.stringify(empty.filter((p) => p.status !== "none")));
    const by = Object.fromEntries((await a.run(() => library.listPolicies(a.id))).map((p) => [p.id, p]));
    assert.equal(by.answering.status, "pass");
    assert.deepEqual([by.backup.status, by.backup.items], ["fail", ["core-sw (10.0.0.2)"]]);
    assert.equal(by.told.status, "pass", "an alert email is saved");
  });

  await t.test("the overview shows no data instead of 0%", async () => {
    const { getDashboard } = await import("../src/modules/overview/overview.service.js");
    const d = await b.run(() => getDashboard(b.userId, b.id));
    assert.equal(d.metrics.network?.uptimePct ?? null, null);
    assert.equal(d.gauge.value, null);
  });
});
