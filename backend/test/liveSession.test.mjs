/**
 * Each request is checked against the account and session as they are now:
 * suspending, signing out, a role change and a password change act at once.
 */
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

test("secrets saved before SECRETS_KEY was set can still be read", async () => {
  const before = { s: process.env.SECRETS_KEY, j: process.env.JWT_SECRET };
  process.env.JWT_SECRET ||= "test-jwt";
  delete process.env.SECRETS_KEY;
  const old = await import("../src/lib/secrets.js?old");
  const sealed = old.sealText("JBSWY3DP");
  assert.doesNotMatch(sealed, /JBSWY3DP/);
  process.env.SECRETS_KEY = "a-new-key";
  const now = await import("../src/lib/secrets.js?new");
  assert.equal(now.openText(sealed), "JBSWY3DP");
  assert.equal(now.openText("PLAINOLD"), "PLAINOLD", "a secret from before encryption still works");
  assert.equal(now.openText(now.sealText("x")), "x");
  for (const [k, v] of [["SECRETS_KEY", before.s], ["JWT_SECRET", before.j]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

test("live sessions", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped } = await import("../src/lib/tenantContext.js");
  const { default: app } = await import("../src/app.js");
  const { generateSecret, totp } = await import("../src/lib/totp.js");
  const { encryptOldMfaSecrets } = await import("../src/modules/platform/platform.scheduler.js");
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const PASS = "first-password";

  const ws = await runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Live ${stamp}`, slug: `live-${stamp}`, code: `LV${stamp}`.slice(-12), plan: "executive" } });
    const admin = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const employee = await prisma.role.create({ data: { name: "employee", tenantId: tenant.id } });
    const user = (n, roleId) => prisma.user.create({ data: { email: `${n}-${stamp}@t.test`, firstName: n, lastName: "T", employeeId: n, passwordHash: bcrypt.hashSync(PASS, 4), status: "active", tenantId: tenant.id, roleId } });
    return { tenant, admin, employee, boss: await user("boss", admin.id), kofi: await user("kofi", admin.id) };
  });
  const server = app.listen(0);
  t.after(async () => {
    server.close();
    await runUnscoped(async () => {
      await prisma.auditLog.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.user.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.tenant.delete({ where: { id: ws.tenant.id } }).catch(() => {});
    });
  });
  const call = async (method, path, token, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body),
    });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const signIn = async (who, extra = {}) => (await call("POST", "/auth/login", null, { email: who.email, password: PASS, employeeId: who.employeeId, ...extra })).data;
  const boss = (await signIn(ws.boss)).token;
  assert.ok(boss);

  await t.test("ending a session stops its token", async () => {
    const { token } = await signIn(ws.kofi);
    assert.equal((await call("GET", "/account/security", token)).status, 200);
    assert.equal((await call("DELETE", `/account/security/sessions/${jwt.decode(token).sessionId}`, token)).status, 204);
    assert.equal((await call("GET", "/account/security", token)).status, 401);
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/notifications/stream?token=${token}`)).status, 401);
  });

  await t.test("a role change applies to a token issued before it", async () => {
    const { token } = await signIn(ws.kofi);
    assert.equal((await call("GET", "/email/logs", token)).status, 200);
    await runUnscoped(() => prisma.user.update({ where: { id: ws.kofi.id }, data: { roleId: ws.employee.id } }));
    assert.equal((await call("GET", "/email/logs", token)).status, 403);
    await runUnscoped(() => prisma.user.update({ where: { id: ws.kofi.id }, data: { roleId: ws.admin.id } }));
  });

  await t.test("a suspended person is out on their next request", async () => {
    const { token } = await signIn(ws.kofi);
    const bare = jwt.sign({ userId: ws.kofi.id, tenantId: ws.tenant.id, role: "enterprise_admin" }, process.env.JWT_SECRET);
    await runUnscoped(() => prisma.user.update({ where: { id: ws.kofi.id }, data: { isActive: false } }));
    assert.equal((await call("GET", "/account/security", token)).status, 401);
    assert.equal((await call("GET", "/account/security", bare)).status, 401, "even a token that names no session");
    await runUnscoped(() => prisma.user.update({ where: { id: ws.kofi.id }, data: { isActive: true } }));
  });

  await t.test("changing the password signs out everywhere else", async () => {
    const here = (await signIn(ws.kofi)).token;
    const elsewhere = (await signIn(ws.kofi)).token;
    assert.equal((await call("POST", "/account/security/password", here, { currentPassword: PASS, newPassword: PASS })).status, 200);
    assert.equal((await call("GET", "/account/security", here)).status, 200);
    assert.equal((await call("GET", "/account/security", elsewhere)).status, 401);
  });

  await t.test("two-factor secrets are stored encrypted, and turning it off needs a code", async () => {
    const secret = generateSecret();
    await runUnscoped(() => prisma.user.update({ where: { id: ws.boss.id }, data: { mfaSecret: secret, mfaEnabled: true } }));
    await runUnscoped(encryptOldMfaSecrets);
    const row = await runUnscoped(() => prisma.user.findUnique({ where: { id: ws.boss.id } }));
    assert.ok(row.mfaSecret.startsWith("enc1."));
    assert.equal((await signIn(ws.boss)).mfaRequired, true);
    assert.ok((await signIn(ws.boss, { mfaCode: totp(secret) })).token, "the encrypted secret still signs in");
    assert.equal((await call("POST", "/account/security/mfa/disable", boss, {})).status, 400);
    assert.equal((await call("POST", "/account/security/mfa/disable", boss, { code: totp(secret) })).status, 200);
  });

  await t.test("only SUL TECH accounts are marked for recording", async () => {
    const before = process.env.STAFF_EMAILS;
    assert.equal((await signIn(ws.boss)).user.staff, false, "a customer's admin is not staff");
    process.env.STAFF_EMAILS = `someone@t.test, ${ws.boss.email.toUpperCase()}`;
    assert.equal((await signIn(ws.boss)).user.staff, true);
    assert.equal((await signIn(ws.kofi)).user.staff, false);
    if (before === undefined) delete process.env.STAFF_EMAILS; else process.env.STAFF_EMAILS = before;
  });
});
