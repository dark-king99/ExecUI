/**
 * The application cache: repeated reads skip the database, and nobody is ever
 * shown old data, another person's data or another organization's data.
 * Runs on the in-memory store, and again on Redis when TEST_REDIS_URL is set.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { modelsRead, modelsWritten } from "../src/lib/cacheDeps.js";
import { isCloudflare, trustProxy, siteHeaders, uploadHeaders } from "../src/lib/httpCaching.js";
import {
  cacheableRoute, cacheStatus, closeCache, memoryStore, redisStore, shared, skipCache, useStore,
} from "../src/lib/cache.js";

const HAS_DB = !!process.env.DATABASE_URL;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await wait(30); };

test("a query's tables include its relations", () => {
  assert.deepEqual([...modelsRead("User", { where: { role: { name: "x" } }, include: { role: { include: { rolePermissions: { include: { permission: true } } } } } })].sort(),
    ["Permission", "Role", "RolePermission", "User"]);
  assert.deepEqual([...modelsRead("User", { select: { id: true, role: false } })], ["User"]);
  assert.ok(modelsWritten("Tenant", "delete", {}).has("CrmOpportunity"), "deleting cascades");
  assert.deepEqual([...modelsWritten("User", "update", { data: { firstName: "A" }, include: { role: true } })], ["User"]);
  assert.ok(modelsWritten("User", "update", { data: { role: { update: { name: "x" } } } }).has("Role"));
});

test("pay, credentials, sessions and streams are never cached", () => {
  for (const p of ["/hr/me/payslips", "/hr/people/1/compensation", "/hr/people/1/components", "/payroll/runs",
    "/account/security", "/account/security/sessions", "/account/billing", "/users/admin/workspace/sessions",
    "/integrations", "/connections", "/notifications/stream", "/auth/me", "/search", "/execai/plans", "/governance/export"]) {
    assert.equal(cacheableRoute(p), false, p);
  }
  for (const p of ["/overview/dashboard", "/crm/deals", "/notifications/unread-count", "/hr/people", "/account/profile"]) {
    assert.equal(cacheableRoute(p), true, p);
  }
});

test("client addresses are right with and without Cloudflare", () => {
  assert.ok(isCloudflare("104.16.1.1") && isCloudflare("::ffff:172.64.0.9") && isCloudflare("2606:4700::1"));
  assert.ok(!isCloudflare("8.8.8.8") && !isCloudflare("2001:db8::1") && !isCloudflare("") && !isCloudflare(undefined));
  assert.equal(trustProxy("10.0.0.1", 0), true);
  assert.equal(trustProxy("162.158.1.1", 1), true);
  assert.equal(trustProxy("8.8.8.8", 1), false, "a caller who skips the CDN can't name their own address");
  assert.equal(trustProxy("162.158.1.1", 2), false);
});

test("files get the right lifetime", () => {
  const of = (fn, file) => { let v; fn({ setHeader: (_k, x) => { v = x; } }, file); return v; };
  assert.match(of(siteHeaders, "/x/dist/assets/index-abc.js"), /immutable/);
  assert.equal(of(siteHeaders, "/x/dist/privacy.html"), "no-cache");
  assert.match(of(siteHeaders, "/x/dist/favicon.png"), /max-age=86400/);
  assert.match(of(uploadHeaders, "/s/avatar-1-aa.png"), /^public/);
  assert.match(of(uploadHeaders, "/s/upload-1-aa.pdf"), /^private/);
  assert.match(of(uploadHeaders, "/s/document-1-aa.pdf"), /^private/);
});

const stores = [["memory", memoryStore]];
if (process.env.TEST_REDIS_URL) stores.push(["redis", () => redisStore(process.env.TEST_REDIS_URL)]);

for (const [name, make] of stores) {
  test(`cache on ${name}`, { skip: !HAS_DB && "DATABASE_URL not set" }, async (t) => {
    useStore(make());
    await until(() => cacheStatus().up);
    assert.deepEqual(cacheStatus(), { store: name, up: true });

    const { default: prisma } = await import("../src/config/database.js");
    const { runUnscoped, runWithTenant } = await import("../src/lib/tenantContext.js");
    const { default: app } = await import("../src/app.js");
    const jwt = (await import("jsonwebtoken")).default;

    const org = (label) => runUnscoped(async () => {
      const stamp = `${label}${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
      const tenant = await prisma.tenant.create({ data: { name: stamp, slug: stamp, code: stamp.slice(-12), plan: "executive" } });
      const admin = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
      const staff = await prisma.role.create({ data: { name: "employee", tenantId: tenant.id } });
      const person = (n, roleId) => prisma.user.create({ data: { email: `${n}-${stamp}@t.test`, firstName: n, lastName: "T", passwordHash: "x", tenantId: tenant.id, roleId } });
      return { tenant, admin, staff, boss: await person("boss", admin.id), ann: await person("ann", staff.id) };
    });
    const a = await org("a"), b = await org("b");
    const server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}/api`;
    t.after(async () => {
      server.close();
      await runUnscoped(async () => {
        for (const { tenant: { id: tenantId } } of [a, b]) {
          for (const m of ["auditLog", "notification", "crmOpportunity", "contact", "user", "role"]) await prisma[m].deleteMany({ where: { tenantId } });
          await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {});
        }
      });
      await closeCache();
    });
    const token = (o, u, role) => jwt.sign({ userId: u.id, tenantId: o.tenant.id, role, department: "executive" }, process.env.JWT_SECRET);
    const boss = token(a, a.boss, "enterprise_admin"), other = token(b, b.boss, "enterprise_admin");
    const get = async (path, who = boss) => {
      const r = await fetch(base + path, { headers: { Authorization: `Bearer ${who}` } });
      const data = await r.json();
      await wait(25); // the answer is stored just after it is sent
      return { status: r.status, cache: r.headers.get("x-cache"), control: r.headers.get("cache-control"), data };
    };
    const inA = (fn) => runWithTenant({ tenantId: a.tenant.id }, fn);
    const contact = (tenantId, n) => ({ tenantId, name: `${n} C`, key: `${n}-${Math.random()}`, email: `${n}-${tenantId}@c.test` });
    const names = (r) => JSON.stringify(r.data);

    await t.test("a repeated read comes from the cache, unchanged", async () => {
      const first = await get("/crm/customers"), again = await get("/crm/customers");
      assert.equal(first.status, 200, names(first));
      assert.equal(first.cache, "MISS"); assert.equal(again.cache, "HIT");
      assert.deepEqual(again.data, first.data);
      assert.match(again.control, /^private/, "a CDN must never keep it");
    });

    await t.test("every kind of write shows on the next read", async () => {
      const writes = [
        ["create", () => prisma.contact.create({ data: contact(a.tenant.id, "Cara") }), /Cara/],
        ["createMany", () => prisma.contact.createMany({ data: [contact(a.tenant.id, "Manny")] }), /Manny/],
        ["updateMany", () => prisma.contact.updateMany({ where: { name: { startsWith: "Cara" } }, data: { name: "Dora" } }), /Dora/],
        ["transaction", () => prisma.$transaction(async (tx) => {
          await tx.contact.create({ data: contact(a.tenant.id, "Tess") });
          await get("/crm/customers"); // read while it is still uncommitted
          await wait(20);
        }), /Tess/],
        ["batch transaction", () => prisma.$transaction([prisma.contact.create({ data: contact(a.tenant.id, "Bashir") })]), /Bashir/],
      ];
      for (const [kind, write, expected] of writes) {
        await get("/crm/customers");
        assert.equal((await get("/crm/customers")).cache, "HIT", kind);
        await inA(write);
        assert.match(names(await get("/crm/customers")), expected, kind);
      }
      await inA(() => prisma.contact.deleteMany({ where: { name: { startsWith: "Dora" } } }));
      assert.doesNotMatch(names(await get("/crm/customers")), /Dora/, "deleteMany");
      // A background job outside any request, with no organization named.
      await get("/crm/customers");
      await runUnscoped(() => prisma.contact.updateMany({ where: { email: `Tess-${a.tenant.id}@c.test` }, data: { name: "Uma" } }));
      assert.match(names(await get("/crm/customers")), /Uma/, "job without an organization");
    });

    await t.test("a change elsewhere leaves the answer in place", async () => {
      await get("/crm/customers");
      await runWithTenant({ tenantId: b.tenant.id }, () => prisma.contact.create({ data: contact(b.tenant.id, "Zed") }));
      await inA(() => prisma.notification.create({ data: { tenantId: a.tenant.id, userId: a.boss.id, type: "system", title: "Hi" } }));
      assert.equal((await get("/crm/customers")).cache, "HIT");
    });

    await t.test("organizations and people never share answers", async () => {
      const theirs = await get("/crm/customers", other);
      assert.equal(theirs.cache, "MISS");
      assert.match(names(theirs), /Zed/); assert.doesNotMatch(names(theirs), /Uma|Tess/);
      assert.doesNotMatch(names(await get("/crm/customers")), /Zed/);
      const mine = await get("/account/profile"), ann = await get("/account/profile", token(a, a.ann, "employee"));
      assert.match(names(mine), /boss-/); assert.match(names(ann), /ann-/);
    });

    await t.test("department, plan and permission changes apply at once", async () => {
      const { tenantBlockReason, requireModule } = await import("../src/middleware/access.middleware.js");
      const { requirePermission } = await import("../src/middleware/permission.middleware.js");
      const ask = (mw) => new Promise((resolve) => {
        const res = { status(c) { this.code = c; return this; }, json() { resolve(this.code); } };
        mw({ user: { userId: a.ann.id, tenantId: a.tenant.id, role: "employee" } }, res, () => resolve(200));
      });
      const perm = () => inA(() => ask(requirePermission("cache.test")));
      assert.equal(await perm(), 403); assert.equal(await perm(), 403);
      await inA(() => prisma.user.update({ where: { id: a.ann.id }, data: { roleId: a.admin.id } }));
      assert.equal(await perm(), 200, "promoted");
      await inA(() => prisma.user.update({ where: { id: a.ann.id }, data: { roleId: a.staff.id } }));
      assert.equal(await perm(), 403, "demoted");

      const crm = () => inA(() => ask(requireModule("crm")));
      await inA(() => prisma.user.update({ where: { id: a.ann.id }, data: { department: "sales" } }));
      assert.equal(await crm(), 200);
      await inA(() => prisma.user.update({ where: { id: a.ann.id }, data: { department: "it" } }));
      assert.equal(await crm(), 403, "moved department");
      await tenantBlockReason(a.tenant.id);

      // The loader hands back a query that hasn't started yet, as most one-line loaders do.
      const plan = () => shared("t.lazy", a.tenant.id, null, () => prisma.tenant.findUnique({ where: { id: a.tenant.id }, select: { plan: true } }));
      assert.equal((await plan()).plan, "executive");
      await runUnscoped(() => prisma.tenant.update({ where: { id: a.tenant.id }, data: { plan: "starter" } }));
      assert.equal((await plan()).plan, "starter", "a plan change");
      await runUnscoped(() => prisma.tenant.update({ where: { id: a.tenant.id }, data: { plan: "executive" } }));
    });

    await t.test("a hundred people asking at once cost one query", async () => {
      let loads = 0;
      const ask = () => shared("t.burst", a.tenant.id, null, async () => { loads++; await prisma.contact.count({ where: { tenantId: a.tenant.id } }); await wait(40); return { n: loads }; });
      const all = await Promise.all(Array.from({ length: 100 }, ask));
      assert.equal(loads, 1);
      assert.deepEqual(all[99], { n: 1 });
      await ask(); assert.equal(loads, 1);
    });

    await t.test("a change during a slow load isn't hidden by it", async () => {
      const load = (gate) => inA(() => shared("t.race", a.tenant.id, null, async () => {
        const n = await prisma.contact.count({ where: { tenantId: a.tenant.id } });
        await gate; return n;
      }));
      let open; const slow = load(new Promise((r) => { open = r; }));
      await wait(40);
      await inA(() => prisma.contact.create({ data: contact(a.tenant.id, "Late") }));
      const fresh = load(); await wait(40); open();
      assert.equal(await fresh, (await slow) + 1);
      assert.equal(await load(), await fresh);
    });

    await t.test("unsafe answers aren't kept", async () => {
      const twice = async (label, loader) => {
        let n = 0;
        const run = () => inA(() => shared(`t.${label}`, a.tenant.id, null, async () => { n++; return loader(); }));
        await run().catch(() => {}); await run().catch(() => {});
        return n;
      };
      assert.equal(await twice("plain", () => prisma.contact.count()), 1);
      assert.equal(await twice("write", () => prisma.contact.updateMany({ where: { name: { startsWith: "Uma" } }, data: { name: "Uma" } })), 2);
      assert.equal(await twice("cross-org", () => runUnscoped(() => prisma.contact.count())), 2);
      assert.equal(await twice("raw", () => prisma.$queryRaw`SELECT 1 AS one`), 2);
      assert.equal(await twice("swallowed error", () => prisma.contact.findMany({ where: { nope: 1 } }).catch(() => [])), 2);
      assert.equal(await twice("asked not to", () => { skipCache(); return 1; }), 2);
      assert.equal(await twice("failed", () => { throw new Error("x"); }), 2);
    });
  });
}

test("with Redis unreachable the app still works, and changes aren't lost", { skip: !HAS_DB && "DATABASE_URL not set" }, async () => {
  useStore(redisStore("redis://127.0.0.1:1"));
  let n = 0;
  const ask = () => shared("t.down", "org", null, async () => ++n);
  assert.equal(await ask(), 1); assert.equal(await ask(), 2);
  assert.equal(cacheStatus().up, false);
  await closeCache();

  // Delivery fails once: no cached answer may be used until it has gone through.
  const { noteWrite } = await import("../src/lib/cache.js");
  const inner = memoryStore(); let broken = false;
  useStore({ ...inner, bump: (p) => (broken ? Promise.reject(new Error("down")) : inner.bump(p)) });
  const { noteRead } = await import("../src/lib/cache.js");
  let value = "old";
  const read = () => shared("t.lost", "org", null, () => { noteRead(["Contact"], "org", true); return value; });
  assert.equal(await read(), "old");
  broken = true; value = "new"; await noteWrite("org", ["Contact"]);
  assert.equal(await read(), "new");
  broken = false;
  assert.equal(await read(), "new"); assert.equal(await read(), "new");
  useStore(memoryStore());
});
