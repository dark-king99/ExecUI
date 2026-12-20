/**
 * Getting back in: forgotten password and employee ID, a lost phone, a missed
 * invitation, signing out, and removing someone who has worked here.
 * Resend is a fake `fetch`; the database and HTTP routes are real.
 */
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
process.env.RESEND_API_KEY ||= "re_test_recovery";

test("account recovery", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped } = await import("../src/lib/tenantContext.js");
  const { default: app } = await import("../src/app.js");
  const { totp } = await import("../src/lib/totp.js");
  const { resetPassword } = await import("../src/modules/auth/recovery.service.js");
  const { notify } = await import("../src/modules/notifications/notifications.service.js");
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const PASS = "first-password";

  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).startsWith("https://api.resend.com")) return original(url, init);
    const body = JSON.parse(init.body);
    sent.push({ to: body.to[0], subject: body.subject, html: body.html, text: body.text });
    return new Response(JSON.stringify({ id: `em_${sent.length}` }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const ws = await runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Rec ${stamp}`, slug: `rec-${stamp}`, code: `RC${stamp}`.slice(-12), plan: "executive" } });
    const admin = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const employee = await prisma.role.create({ data: { name: "employee", tenantId: tenant.id } });
    const user = (n, roleId, extra = {}) => prisma.user.create({ data: { email: `${n}-${stamp}@T.test`, firstName: n, lastName: "T", employeeId: `id${n}`, passwordHash: bcrypt.hashSync(PASS, 4), status: "active", tenantId: tenant.id, roleId, ...extra } });
    return {
      tenant, boss: await user("boss", admin.id), ama: await user("ama", employee.id), kofi: await user("kofi", employee.id),
      invited: await user("newbie", employee.id, { passwordHash: null, status: "invited" }), idle: await user("idle", employee.id),
    };
  });
  const server = app.listen(0);
  t.after(async () => {
    globalThis.fetch = original;
    server.close();
    await runUnscoped(async () => {
      await prisma.auditLog.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.user.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.tenant.delete({ where: { id: ws.tenant.id } }).catch(() => {});
    });
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, token, body) => {
    const r = await original(`${base}${path}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };
  const signIn = (who, extra = {}) => call("POST", "/auth/login", null, { email: who.email, password: PASS, employeeId: who.employeeId, ...extra });
  const mailTo = async (who, n = 1) => {
    for (let i = 0; i < 100; i++) {
      const got = sent.filter((m) => m.to === who.email);
      if (got.length >= n) return got.at(-1);
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`no email to ${who.email}`);
  };
  const boss = (await signIn(ws.boss)).data.token;

  await t.test("the answer is the same for an unknown address, and nothing is sent", async () => {
    const before = sent.length;
    const a = await call("POST", "/auth/forgot-password", null, { email: `nobody-${stamp}@t.test` });
    assert.deepEqual([a.status, a.data], [200, { ok: true }]);
    assert.equal(sent.length, before);
  });

  await t.test("a reset link works once, ends every session and keeps the employee ID handy", async () => {
    const old = (await signIn(ws.ama)).data.token;
    // Capital letters don't matter.
    const r = await call("POST", "/auth/forgot-password", null, { email: ws.ama.email.toUpperCase() });
    assert.deepEqual([r.status, r.data], [200, { ok: true }]);
    const mail = await mailTo(ws.ama);
    assert.match(mail.html, /idama/, "the employee ID is in the email");
    const token = /#reset=([\w-]+)/.exec(mail.text)[1];
    const row = await runUnscoped(() => prisma.passwordReset.findFirst({ where: { userId: ws.ama.id } }));
    assert.notEqual(row.tokenHash, token, "only a hash is stored");

    assert.equal((await call("POST", "/auth/reset-password", null, { token, password: "short" })).status, 400);
    const done = await call("POST", "/auth/reset-password", null, { token, password: "second-password" });
    assert.equal(done.status, 200);
    assert.equal(done.data.employeeId, "idama");
    assert.equal(done.data.token, undefined, "resetting doesn't sign anyone in");
    assert.equal((await call("POST", "/auth/reset-password", null, { token, password: "third-password" })).status, 410);
    assert.equal((await call("GET", "/account/security", old)).status, 401, "other devices are signed out");
    assert.equal((await signIn(ws.ama)).status, 401);
    assert.equal((await signIn(ws.ama, { password: "second-password" })).status, 200);
  });

  await t.test("two uses at once: one wins", async () => {
    await call("POST", "/auth/forgot-password", null, { email: ws.kofi.email });
    const token = /#reset=([\w-]+)/.exec((await mailTo(ws.kofi)).text)[1];
    const r = await Promise.allSettled([resetPassword({ token, password: PASS }), resetPassword({ token, password: "other-password" })]);
    assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
    await runUnscoped(() => prisma.user.update({ where: { id: ws.kofi.id }, data: { passwordHash: bcrypt.hashSync(PASS, 4) } }));
  });

  await t.test("an expired link is refused", async () => {
    await runUnscoped(() => prisma.passwordReset.deleteMany({ where: { userId: ws.kofi.id } }));
    const n = sent.filter((m) => m.to === ws.kofi.email).length;
    await call("POST", "/auth/forgot-password", null, { email: ws.kofi.email });
    const token = /#reset=([\w-]+)/.exec((await mailTo(ws.kofi, n + 1)).text)[1];
    await runUnscoped(() => prisma.passwordReset.updateMany({ where: { userId: ws.kofi.id }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    assert.equal((await call("POST", "/auth/reset-password", null, { token, password: "another-password" })).status, 410);
  });

  await t.test("someone who hasn't joined gets the joining details again", async () => {
    const r = await call("POST", `/users/admin/users/${ws.invited.id}/send-access`, boss);
    assert.deepEqual([r.status, r.data.kind], [200, "invited"]);
    const mail = await mailTo(ws.invited);
    assert.match(mail.html, new RegExp(ws.tenant.code));
    assert.match(mail.html, /idnewbie/);
    assert.doesNotMatch(mail.text, /#reset=/);
    await call("POST", `/users/admin/users/${ws.invited.id}/send-access`, boss);
    await call("POST", `/users/admin/users/${ws.invited.id}/send-access`, boss);
    assert.equal((await call("POST", `/users/admin/users/${ws.invited.id}/send-access`, boss)).status, 429, "three an hour");
  });

  await t.test("recovery codes stand in for a lost phone, once each; an administrator can reset it", async () => {
    const token = (await signIn(ws.kofi)).data.token;
    const { secret } = (await call("POST", "/account/security/mfa/enable", token)).data;
    const on = await call("POST", "/account/security/mfa/verify", token, { code: totp(secret) });
    assert.equal(on.data.recoveryCodes.length, 10);
    const [code] = on.data.recoveryCodes;
    assert.equal((await signIn(ws.kofi)).data.mfaRequired, true);
    assert.equal((await signIn(ws.kofi, { mfaCode: "AAAA-BBBB-CCCC" })).status, 401);
    assert.ok((await signIn(ws.kofi, { mfaCode: code.toLowerCase() })).data.token);
    assert.equal((await signIn(ws.kofi, { mfaCode: code })).status, 401, "a code works once");
    assert.equal((await call("GET", "/account/security", token)).data.mfa.recoveryCodesLeft, 9);

    assert.equal((await call("POST", `/users/admin/users/${ws.kofi.id}/reset-mfa`, token)).status, 403, "administrators only");
    assert.equal((await call("POST", `/users/admin/users/${ws.kofi.id}/reset-mfa`, boss)).status, 200);
    assert.equal((await call("GET", "/account/security", token)).status, 401);
    assert.ok((await signIn(ws.kofi)).data.token);
  });

  await t.test("signing out ends the session", async () => {
    const { token } = (await signIn(ws.kofi)).data;
    assert.equal((await call("POST", "/auth/logout", token)).status, 200);
    assert.equal((await call("GET", "/account/security", token)).status, 401);
  });

  await t.test("the audit log and its export are for administrators", async () => {
    const { token } = (await signIn(ws.kofi)).data;
    assert.equal((await call("GET", "/account/audit-logs", token)).status, 403);
    assert.equal((await call("GET", "/account/audit-logs/export", token)).status, 403);
    await runUnscoped(() => prisma.auditLog.create({ data: { tenantId: ws.tenant.id, userId: ws.boss.id, action: "note", resource: "account", detail: '=HYPERLINK("x"), "y"' } }));
    const csv = await call("GET", "/account/audit-logs/export", boss);
    assert.match(csv.headers.get("content-disposition"), /audit-log-.*\.csv/);
    assert.match(csv.data, /password_reset/);
    assert.match(csv.data, /"'=HYPERLINK\(""x""\), ""y"""/, "a formula can't run in a spreadsheet");
  });

  await t.test("notification choices are kept and followed", async () => {
    const { token } = (await signIn(ws.kofi)).data;
    const now = (await call("GET", "/account/notifications/preferences", token)).data;
    assert.equal(now.categories.find((c) => c.id === "approvals").email, true);
    const count = () => runUnscoped(() => prisma.notification.count({ where: { userId: ws.kofi.id } }));
    const send = (type) => notify({ tenantId: ws.tenant.id, userId: ws.kofi.id, type, title: `About ${type}`, link: "/crm/activities" });
    await send("task");
    assert.equal(await count(), 1);
    const saved = await call("PUT", "/account/notifications/preferences", token, { categories: [{ id: "tasks", inApp: false, email: true }, { id: "system", inApp: false }] });
    assert.deepEqual([saved.data.categories.find((c) => c.id === "tasks").inApp, saved.data.categories.find((c) => c.id === "system").inApp], [false, true]);
    const n = sent.filter((m) => m.to === ws.kofi.email).length;
    await send("task");
    assert.equal(await count(), 1, "switched off in the app");
    assert.equal((await mailTo(ws.kofi, n + 1)).subject, "About task");
    await send("system");
    assert.equal(await count(), 2, "billing and account notices always arrive");
  });

  await t.test("removing someone: their access goes, their past work keeps their name", async () => {
    const { token } = (await signIn(ws.ama, { password: "second-password" })).data;
    const r = await call("DELETE", `/users/admin/users/${ws.ama.id}`, boss);
    assert.deepEqual([r.status, r.data.deleted], [200, false]);
    assert.equal((await call("GET", "/account/security", token)).status, 401);
    assert.equal((await signIn(ws.ama, { password: "second-password" })).status, 401);
    const list = (await call("GET", "/users/admin/users", boss)).data;
    assert.ok(!list.some((u) => u.id === ws.ama.id));
    assert.equal((await call("POST", "/users/admin/invite", boss, { email: ws.ama.email, firstName: "Ama", lastName: "Again" })).status, 200, "the address can be invited again");
    assert.equal((await call("DELETE", `/users/admin/users/${ws.idle.id}`, boss)).data.deleted, true, "someone with no history is deleted");
  });
});
