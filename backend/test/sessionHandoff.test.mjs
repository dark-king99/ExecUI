/**
 * Cross-domain sign-in hand-off (executiveui.com → app.executiveui.com):
 * a one-time code, stored only as a hash, valid 60 seconds, usable once.
 */
import test from "node:test";
import assert from "node:assert/strict";

const HAS_DB = !!process.env.DATABASE_URL;

test("session hand-off", { skip: !HAS_DB && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped } = await import("../src/lib/tenantContext.js");
  const { default: app } = await import("../src/app.js");
  const jwt = (await import("jsonwebtoken")).default;

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ws = await runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Handoff ${stamp}`, slug: `handoff-${stamp}`, code: `HO${stamp}`.slice(0, 12), plan: "executive" } });
    const role = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const user = await prisma.user.create({ data: { email: `handoff-${stamp}@t.test`, firstName: "Ama", lastName: "Admin", passwordHash: "x", tenantId: tenant.id, roleId: role.id } });
    return { tenant, user };
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;
  t.after(async () => {
    server.close();
    await runUnscoped(async () => {
      await prisma.sessionHandoff.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.userSession.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.auditLog.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.user.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.role.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.tenant.delete({ where: { id: ws.tenant.id } }).catch(() => {});
    });
  });
  const token = jwt.sign({ userId: ws.user.id, tenantId: ws.tenant.id, role: "enterprise_admin" }, process.env.JWT_SECRET);
  const post = async (path, body, auth) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body ?? {}) });
    return { status: r.status, data: await r.json() };
  };

  assert.equal((await post("/handoff", {})).status, 401, "only a signed-in person can ask for a code");
  const h = await post("/handoff", {}, token);
  assert.equal(h.status, 200);
  assert.ok(h.data.code.length >= 40);
  const stored = await runUnscoped(() => prisma.sessionHandoff.findFirst({ where: { tenantId: ws.tenant.id } }));
  assert.notEqual(stored.codeHash, h.data.code, "only a hash is stored");

  const r = await post("/handoff/redeem", { code: h.data.code });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.id, ws.user.id);
  const decoded = jwt.verify(r.data.token, process.env.JWT_SECRET);
  assert.equal(decoded.tenantId, ws.tenant.id);
  assert.ok(decoded.sessionId, "the workspace gets its own session");

  assert.equal((await post("/handoff/redeem", { code: h.data.code })).status, 410, "a code works once");
  assert.equal((await post("/handoff/redeem", { code: "x".repeat(43) })).status, 410, "an unknown code is refused");

  const late = await post("/handoff", {}, token);
  await runUnscoped(() => prisma.sessionHandoff.updateMany({ where: { tenantId: ws.tenant.id, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } }));
  assert.equal((await post("/handoff/redeem", { code: late.data.code })).status, 410, "an expired code is refused");

  // The workspace intro: never for existing accounts, once for the creator.
  assert.equal((await post("/intro/claim", {})).status, 401);
  assert.deepEqual((await post("/intro/claim", {}, token)).data, { show: false });
  await runUnscoped(() => prisma.user.update({ where: { id: ws.user.id }, data: { introPending: true } }));
  const claims = await Promise.all(Array.from({ length: 5 }, () => post("/intro/claim", {}, token)));
  assert.equal(claims.filter((c) => c.data.show).length, 1, "two tabs can't both show it");
  assert.deepEqual((await post("/intro/claim", {}, token)).data, { show: false }, "never again");

  // Simultaneous redemptions of one code: exactly one session.
  const once = await post("/handoff", {}, token);
  const results = await Promise.all(Array.from({ length: 5 }, () => post("/handoff/redeem", { code: once.data.code })));
  assert.equal(results.filter((x) => x.status === 200).length, 1);
});
