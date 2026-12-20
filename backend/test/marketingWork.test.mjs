/**
 * Marketing reports what happened and nothing else: social posts are "posted"
 * when someone posted them, revenue comes from won deals, results from counts
 * people enter, and website banners are shown and counted for real.
 */
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";

test("marketing work", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  // The writing tools must say they're unavailable, so switch the model off.
  for (const k of ["AI_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "AI_BASE_URL"]) delete process.env[k];
  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped, runWithTenant } = await import("../src/lib/tenantContext.js");
  const { aiConfigured } = await import("../src/lib/ai.js");
  const social = await import("../src/modules/marketing/social/social.service.js");
  const { recordEvent, setConsent } = await import("../src/modules/marketing/foundation.js");
  const { default: app } = await import("../src/app.js");
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const make = (tag) => runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Mkt ${tag} ${stamp}`, slug: `mkt-${tag}-${stamp}`, code: `${tag}${stamp.slice(-11)}`, plan: "executive" } });
    const admin = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const employee = await prisma.role.create({ data: { name: "employee", tenantId: tenant.id } });
    const user = (n, roleId, department) => prisma.user.create({ data: { email: `${n}-${tag}-${stamp}@t.test`, firstName: n, lastName: "T", employeeId: n, passwordHash: bcrypt.hashSync("pw-pw-pw-pw", 4), status: "active", tenantId: tenant.id, roleId, department } });
    return { tenant, boss: await user("boss", admin.id), rep: await user("rep", employee.id, "Marketing") };
  });
  const [ws, other] = [await make("a"), await make("b")];
  const tenantId = ws.tenant.id;
  const inT = (fn) => runWithTenant({ tenantId }, fn);
  const server = app.listen(0);
  t.after(async () => {
    server.close();
    await runUnscoped(async () => {
      for (const w of [ws, other]) {
        for (const m of ["auditLog", "crmOpportunity", "user"]) await prisma[m].deleteMany({ where: { tenantId: w.tenant.id } });
        await prisma.tenant.delete({ where: { id: w.tenant.id } }).catch(() => {});
      }
    });
  });
  const base = () => `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, token, body) => {
    const r = await fetch(`${base()}${path}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    const raw = await r.text();
    let data = raw; try { data = JSON.parse(raw); } catch { /* text */ }
    return { status: r.status, data, headers: r.headers };
  };
  const signIn = async (u) => (await call("POST", "/auth/login", null, { email: u.email, password: "pw-pw-pw-pw", employeeId: u.employeeId })).data.token;
  const [boss, rep, stranger] = [await signIn(ws.boss), await signIn(ws.rep), await signIn(other.boss)];
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  const no = async (status, re, ...a) => { const r = await call(...a); assert.equal(r.status, status, JSON.stringify(r.data)); if (re) assert.match(r.data.message, re); };
  const M = "/marketing";

  await t.test("a post goes out when someone says so, platform by platform", async () => {
    const p = await ok("POST", `${M}/social/posts`, boss, { content: "Hello", platforms: ["x", "linkedin"], scheduledAt: new Date(Date.now() + 3600_000) });
    assert.deepEqual([p.status, p.authorName], ["scheduled", "boss T"]);
    await ok("PATCH", `${M}/social/posts/${p.id}`, boss, { content: "Hello again" });
    await runUnscoped(() => prisma.socialPost.update({ where: { id: p.id }, data: { scheduledAt: new Date(Date.now() - 1000) } }));
    await Promise.all([social.releaseDuePosts(), social.releaseDuePosts()]);
    assert.equal((await ok("GET", `${M}/social/posts/${p.id}`, boss)).status, "ready");
    const notes = await runUnscoped(() => prisma.notification.findMany({ where: { tenantId, userId: ws.boss.id, title: { startsWith: "Time to post" } } }));
    assert.deepEqual([notes.length, notes[0].link], [1, `/marketing/social/calendar?open=${p.id}`]);
    await no(400, /not meant|isn't meant/, "POST", `${M}/social/posts/${p.id}/posted`, boss, { platform: "facebook" });
    await no(400, /https/, "POST", `${M}/social/posts/${p.id}/posted`, boss, { platform: "x", url: "javascript:alert(1)" });
    await no(400, /Mark the post/, "PUT", `${M}/social/posts/${p.id}/metrics`, boss, { metrics: { x: { likes: 1 } } });
    const [a, b] = await Promise.all(["x", "linkedin"].map((platform) => ok("POST", `${M}/social/posts/${p.id}/posted`, boss, { platform, url: "https://x.com/1" })));
    assert.deepEqual([a.status, b.status].sort(), ["published", "ready"], "both marks are kept, and the last one finishes it");
    await no(400, /already gone out/, "PATCH", `${M}/social/posts/${p.id}`, boss, { content: "x" });
    await ok("PUT", `${M}/social/posts/${p.id}/metrics`, boss, { metrics: { x: { reach: 200, likes: 9, shares: 1 } } });
    const a1 = await ok("GET", `${M}/social/analytics`, boss);
    assert.deepEqual([a1.reach, a1.engagements, a1.engagementRate, a1.publishedCount], [200, 10, 5, 1]);
    assert.equal((await ok("GET", `${M}/social/growth`, boss)).topPost.engagements, 10);
    await no(404, null, "GET", `${M}/social/posts/${p.id}`, stranger);
  });

  await t.test("followers and messages are the ones people enter", async () => {
    const acc = await ok("POST", `${M}/social/accounts`, boss, { platform: "x", handle: "@acme", followers: 100 });
    assert.equal(acc.handle, "acme");
    await runUnscoped(() => prisma.socialFollowerSnapshot.create({ data: { tenantId, platform: "x", day: new Date(Date.now() - 5 * 86400_000).toISOString().slice(0, 10), followers: 80 } }));
    await ok("PATCH", `${M}/social/accounts/${acc.id}`, boss, { followers: 120 });
    const g = await ok("GET", `${M}/social/growth`, boss);
    assert.deepEqual([g.netNew, g.growthPct, g.totalFollowers], [40, 50, 120]);
    await runUnscoped(() => prisma.socialEngagement.create({ data: { tenantId, platform: "x", authorName: "Made up", text: "sample", simulated: true } }));
    const e = await ok("POST", `${M}/social/engagements`, boss, { platform: "x", authorName: "Ama", text: "Do you ship?", kind: "dm" });
    assert.equal((await ok("GET", `${M}/social/engagements`, boss)).length, 1, "early made-up samples stay hidden");
    await ok("POST", `${M}/social/engagements/${e.id}/reply`, boss, { text: "Yes" });
    assert.equal((await ok("GET", `${M}/social/engagements/stats`, boss)).responseRate, 100);
  });

  await t.test("without a model, writing tools say so instead of inventing text", { skip: aiConfigured() && "a model is configured" }, async () => {
    for (const [path, body] of [["/social/improve", { content: "Hi" }], ["/social/hashtags", { topic: "tea" }], ["/ai/generate", { prompt: "Launch" }]]) await no(503, /isn't available/, "POST", M + path, boss, body);
  });

  let contact;
  await t.test("revenue is credited from what the customer did before buying", async () => {
    contact = await ok("POST", "/crm/customers", boss, { name: "Esi", email: `esi-${stamp}@acme.test`, company: "Acme", jobTitle: "Buyer" });
    await inT(async () => {
      await setConsent(tenantId, contact.id, { status: "subscribed", source: "form", evidence: "test" });
      const ev = (type, channel, daysAgo, key) => recordEvent({ tenantId, type, channel, contactId: contact.id, source: "test", idempotencyKey: key, occurredAt: new Date(Date.now() - daysAgo * 86400_000) });
      await ev("form.submitted", "form", 10, "f"); await ev("email.clicked", "email", 2, "c"); await ev("email.clicked", "email", 200, "old"); await ev("email.sent", "email", 1, "s");
    });
    const ad = await ok("POST", `${M}/campaigns`, boss, { name: "Ads", channel: "paid_search", spent: 400, revenue: 1200, conversions: 2, clicks: 40 });
    await no(400, /Email Studio/, "POST", `${M}/campaigns`, boss, { name: "E", channel: "email" });
    await no(400, /whole number/, "PUT", `${M}/campaigns/${ad.id}`, boss, { clicks: 1.5 });
    await no(404, null, "PUT", `${M}/campaigns/${ad.id}`, stranger, { spent: 1 });
    const d = await ok("POST", "/crm/deals", boss, { name: "Acme deal", value: 3000, stage: "Proposal", contactId: contact.id, source: "Inbound" });
    await ok("PUT", `/crm/deals/${d.id}`, boss, { stage: "Closed Won" });
    const e = await ok("POST", "/crm/deals", boss, { name: "Walk-in", value: 1000, stage: "Proposal", source: "Referral" });
    await ok("PUT", `/crm/deals/${e.id}`, boss, { stage: "Closed Won" });
    const models = Object.fromEntries((await ok("GET", `${M}/attribution/models`, boss)).map((m) => [m.name, m.channels]));
    assert.deepEqual(models["Last touch"], { Email: 75, "No marketing recorded (Referral)": 25 });
    assert.equal(models["First touch"]["Signup forms"], 75, "the click 200 days ago is too old to count");
    assert.deepEqual([models["Even split"].Email, models["Even split"]["Signup forms"]], [37.5, 37.5]);
    const s = await ok("GET", `${M}/analytics/summary`, boss);
    assert.deepEqual([s.totalRevenue, s.totalSpend, s.roas, s.totalConversions], [4200, 400, 10.5, 3]);
    const trend = await ok("GET", `${M}/analytics/trend`, boss);
    assert.deepEqual([trend.length, trend[5].revenue, trend[5].conversions, trend[5].spend, trend[5].leads], [6, 4000, 2, 400, 1]);
    const unit = await ok("GET", `${M}/attribution/ltv-cac`, boss);
    assert.deepEqual([unit.ltv, unit.cac, unit.ltvCacRatio], [2000, 200, 10]);
    const orders = await ok("GET", `${M}/commerce/orders`, boss);
    assert.deepEqual(orders.map((o) => [o.customer, o.value]).sort(), [["Acme", 3000], [null, 1000]].sort());
  });

  await t.test("a score comes with its reasons, and signals follow the rules", async () => {
    const { people } = await ok("GET", `${M}/people`, boss);
    const esi = people.find((p) => p.id === contact.id);
    assert.deepEqual([esi.stage, esi.score, esi.reasons.length], ["Customer", 55, 3], "form 25, click 20, known 10");
    let s = await ok("GET", `${M}/people/signals`, boss);
    assert.deepEqual([s.counts.atRisk, s.counts.upsell], [0, 1]);
    await runUnscoped(() => prisma.crmOpportunity.updateMany({ where: { tenantId, contactId: contact.id }, data: { renewalDate: new Date(Date.now() + 10 * 86400_000) } }));
    s = await ok("GET", `${M}/people/signals`, boss);
    assert.deepEqual([s.counts.atRisk, s.counts.upsell], [1, 0]);
    assert.match(s.atRisk[0].reasons[0], /Renews in/);
    const p = await ok("GET", `${M}/profiles/${contact.id}`, boss);
    assert.ok(p.timeline.some((x) => x.what === "Clicked an email") && p.timeline.some((x) => /Deal won/.test(x.what)));
    await no(404, null, "GET", `${M}/profiles/${contact.id}`, stranger);
  });

  await t.test("an experiment is decided by its numbers", async () => {
    const e = await ok("POST", `${M}/experiments`, boss, { name: "Button" });
    const set = (a, b) => ok("PUT", `${M}/experiments/${e.id}`, boss, { variants: [{ name: "Old", visitors: a[0], conversions: a[1] }, { name: "New", visitors: b[0], conversions: b[1] }] });
    await ok("POST", `${M}/experiments/${e.id}/start`, boss);
    assert.match((await set([50, 1], [50, 9])).verdict, /Too early/);
    assert.equal((await set([1000, 50], [1000, 52])).winner, null);
    const won = await set([1000, 50], [1000, 80]);
    assert.deepEqual([won.winner, won.lift, won.confidence > 99], ["New", 60, true]);
    await no(400, /more conversions/, "PUT", `${M}/experiments/${e.id}`, boss, { variants: [{ name: "a", visitors: 1, conversions: 2 }, { name: "b" }] });
    const done = await ok("POST", `${M}/experiments/${e.id}/finish`, boss);
    assert.deepEqual([done.status, done.result], ["completed", "New beats Old."]);
    await no(400, /finished/, "PUT", `${M}/experiments/${e.id}`, boss, { name: "x" });
    await no(404, null, "DELETE", `${M}/experiments/${e.id}`, stranger);
  });

  await t.test("audiences are counted, exported with consent, and kept while in use", async () => {
    const a = await ok("POST", `${M}/audiences`, boss, { name: "Acme" });
    assert.equal((await ok("GET", `${M}/audiences`, boss))[0].state, "needs rules");
    await ok("PUT", `${M}/audiences/${a.id}/definition`, boss, { definition: { op: "and", rules: [{ field: "email", cmp: "contains", value: "acme.test" }] } });
    await ok("POST", "/crm/customers", boss, { name: "No Consent", email: `nc-${stamp}@acme.test` });
    const [row] = await ok("GET", `${M}/audiences/activation`, boss);
    assert.deepEqual([row.size, row.sendable, row.state], [2, 1, "ready"]);
    const csv = await ok("GET", `${M}/audiences/${a.id}/export`, boss);
    assert.ok(csv.includes(`esi-${stamp}@acme.test`) && !csv.includes("nc-"));
    const [shop] = await ok("GET", `${M}/commerce/audiences`, boss);
    assert.deepEqual([shop.buyers, shop.orders, shop.revenue], [1, 1, 3000]);
    const b = await ok("POST", `${M}/audiences`, boss, { name: "Not Acme" });
    await ok("PUT", `${M}/audiences/${b.id}/definition`, boss, { definition: { op: "and", rules: [{ field: "audience", cmp: "not_member", value: a.id }] } });
    await no(409, /Not Acme/, "DELETE", `${M}/audiences/${a.id}`, boss);
    await ok("DELETE", `${M}/audiences/${b.id}`, boss);
    await ok("DELETE", `${M}/audiences/${a.id}`, boss);
    await no(403, null, "GET", `${M}/audiences/${a.id}/export`, rep);
  });

  await t.test("a website banner is shown by the snippet and counted", async () => {
    const good = { name: "Sale", headline: "20% off </script><b>", buttonText: "See plans", buttonUrl: "/pricing", pagePath: "/shop/*", versionB: { headline: "Save 20%", buttonText: "Look" } };
    for (const [bad, re] of [[{ buttonUrl: "javascript:alert(1)" }, /https/], [{ buttonUrl: "//evil.test" }, /https/], [{ pagePath: "shop" }, /Pages/], [{ headline: "" }, /headline/], [{ buttonUrl: "" }, /both/]]) await no(400, re, "POST", `${M}/personalization`, boss, { ...good, ...bad });
    await no(403, null, "POST", `${M}/personalization`, rep, good);
    const c = await ok("POST", `${M}/personalization`, boss, good);
    const { tag } = await ok("GET", `${M}/personalization/snippet`, boss);
    const path = new URL(tag.match(/src="([^"]+)"/)[1]).pathname.replace(/^\/api/, "");
    const load = () => fetch(`${base()}${path}`, { headers: { referer: "https://shop.example/a" } });
    assert.ok(!(await (await load()).text()).includes(c.id), "a draft isn't served");
    await ok("POST", `${M}/personalization/${c.id}/start`, boss);
    const res = await load(); const js = await res.text();
    assert.ok(js.includes(c.id) && /javascript/.test(res.headers.get("content-type")));
    new Function(js); // parses
    const hit = (body) => fetch(`${base()}${path.replace(/\.js$/, "/hit")}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) });
    for (const h of [{ id: c.id, v: "A", what: "view" }, { id: c.id, v: "B", what: "view" }, { id: c.id, v: "B", what: "click" }, { id: c.id, v: "B", what: "statusX" }]) assert.equal((await hit(h)).status, 204);
    const [now] = await ok("GET", `${M}/personalization`, boss);
    assert.deepEqual([now.a, now.b], [{ views: 1, clicks: 0, rate: 0 }, { views: 1, clicks: 1, rate: 100 }]);
    const m = await ok("GET", `${M}/personalization/metrics`, boss);
    assert.deepEqual([m.installed, m.lastHost, m.active], [true, "shop.example", 1]);
    assert.equal((await ok("PUT", `${M}/personalization/${c.id}`, boss, { name: "Renamed" })).views, 2, "a new name keeps the counts");
    assert.equal((await ok("PUT", `${M}/personalization/${c.id}`, boss, { headline: "New" })).views, 0, "new wording starts again");
    await no(404, null, "PUT", `${M}/personalization/${c.id}`, stranger, { name: "x" });
    assert.equal((await fetch(`${base()}/public/marketing/web/web_${"x".repeat(20)}.js`)).status, 404);
  });
});
