/**
 * Running several copies of the server, files in a bucket, failover behaviour of
 * the database pool, encrypted backups, and who may see the infrastructure page.
 * scripts/failover-exercise.mjs tests the same things by breaking real servers.
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fakeS3 } from "./support/fakeS3.mjs";

const s3 = await fakeS3();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "execui-infra-test-"));
Object.assign(process.env, s3.env("S3", "uploads"), s3.env("BACKUP_S3", "backups"), {
  STORAGE_DIR: path.join(dir, "uploads"), BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
  HEALTH_TOKEN: "health-secret", REDIS_URL: "", INFRA_ALERT_EMAILS: "",
});
test.after(() => { s3.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const { neverRan, connectionLost, FailoverPool } = await import("../src/lib/dbPool.js");
const { encryptTo, decryptTo } = await import("../src/lib/backupFile.js");
const { backupsConfigured } = await import("../src/modules/platform/infrastructure/backups.js");
const { judgeReplication } = await import("../src/modules/platform/infrastructure/checks.js");
const storage = await import("../src/lib/storage.js");

test("a statement is repeated only when it can't have run twice", () => {
  assert.ok(neverRan({ code: "ECONNREFUSED" }));
  assert.ok(neverRan({ code: "25006" }), "refused by a read-only server");
  assert.ok(!neverRan({ code: "ECONNRESET" }), "a write may have been saved before the connection broke");
  assert.ok(connectionLost(new Error("Connection terminated unexpectedly")));
  assert.ok(!neverRan({ code: "23505" }) && !connectionLost({ code: "23505" }), "an ordinary error isn't a failover");
});

test("a backup opens only with its key and only if untouched", async () => {
  const plain = crypto.randomBytes(300_000);
  const enc = path.join(dir, "x.enc"), out = path.join(dir, "x.out");
  const { size, sha256 } = await encryptTo(enc, Readable.from([plain.subarray(0, 1000), plain.subarray(1000)]));
  const bytes = fs.readFileSync(enc);
  assert.equal(size, bytes.length);
  assert.equal(sha256, crypto.createHash("sha256").update(bytes).digest("hex"));
  await decryptTo(out, enc);
  assert.ok(fs.readFileSync(out).equals(plain));
  bytes[5000] ^= 1; fs.writeFileSync(enc, bytes);
  await assert.rejects(decryptTo(out, enc));
  bytes[5000] ^= 1; fs.writeFileSync(enc, bytes);
  const key = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = "another-key-another-key-another-key";
  await assert.rejects(decryptTo(out, enc));
  process.env.BACKUP_ENCRYPTION_KEY = key;
});

test("missing backup settings are named; a short key is refused", () => {
  assert.deepEqual(backupsConfigured({}).missing.length, 4);
  assert.match(backupsConfigured({ ...process.env, BACKUP_ENCRYPTION_KEY: "short" }).missing[0], /32 characters/);
});

test("a standby that is too far behind is reported as critical", () => {
  const s = (o) => ({ state: "streaming", secondsBehind: 0, ...o });
  assert.equal(judgeReplication({ standbys: [] }).status, "off");
  assert.equal(judgeReplication({ standbys: [s()] }).status, "ok");
  assert.equal(judgeReplication({ standbys: [s({ secondsBehind: 20 })] }).status, "warning");
  assert.equal(judgeReplication({ standbys: [s({ secondsBehind: 90 })] }).status, "critical");
  assert.equal(judgeReplication({ standbys: [s({ state: "catchup" })] }).status, "critical");
});

test("files saved to the bucket don't stay on the machine, and can be read back", async () => {
  await storage.save("document-1.txt", Buffer.from("hello"));
  assert.ok(!fs.existsSync(storage.pathFor("document-1.txt")));
  let text = "";
  for await (const c of await storage.openRead("/api/uploads/document-1.txt")) text += c;
  assert.equal(text, "hello");
  storage.remove("/api/uploads/document-1.txt");
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!s3.objects.has("uploads/document-1.txt"));
});

test("with the database", { skip: !process.env.DATABASE_URL && "DATABASE_URL not set" }, async (t) => {
  const { default: prisma, pool: appPool } = await import("../src/config/database.js");
  const { runUnscoped } = await import("../src/lib/tenantContext.js");
  const { claimJob, runLeased, finishJob } = await import("../src/lib/jobs.js");
  const { default: app } = await import("../src/app.js");
  const { default: jwt } = await import("jsonwebtoken");
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const job = `test_${stamp}`;
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  const ws = await runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Infra ${stamp}`, slug: `infra-${stamp}`, code: `IN${stamp}`.slice(-12), plan: "executive" } });
    const role = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    const user = (n, over) => prisma.user.create({ data: { email: `${n}-${stamp}@t.test`, firstName: n, lastName: "T", status: "active", tenantId: tenant.id, roleId: role.id, ...over } });
    return { tenant, customer: await user("customer", { emailVerifiedAt: new Date(), mfaEnabled: true }), staff: await user("staff", { emailVerifiedAt: new Date(), mfaEnabled: true }), noMfa: await user("nomfa", { emailVerifiedAt: new Date() }), claimed: await user("claimed", { mfaEnabled: true }) };
  });
  process.env.STAFF_EMAILS = [ws.staff, ws.noMfa, ws.claimed].map((u) => u.email).join(",");
  t.after(async () => {
    server.close();
    await runUnscoped(async () => {
      await prisma.jobLease.deleteMany({ where: { name: { startsWith: job } } });
      await prisma.infraEvent.deleteMany({ where: { userId: ws.staff.id } });
      await prisma.auditLog.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.user.deleteMany({ where: { tenantId: ws.tenant.id } });
      await prisma.tenant.delete({ where: { id: ws.tenant.id } }).catch(() => {});
    });
    await appPool.end();
  });
  const call = async (who, method, p, body) => {
    const token = jwt.sign({ userId: who.id, tenantId: ws.tenant.id, role: "enterprise_admin" }, process.env.JWT_SECRET, { expiresIn: "5m" });
    const r = await fetch(`${base}/api/platform/infrastructure${p}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };

  await t.test("many servers, one run", async () => {
    let runs = 0;
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => runLeased(job, async () => { runs += 1; await new Promise((r) => setTimeout(r, 50)); return {}; }, { owner: `s${i}`, everyMs: 3_600_000 })));
    assert.equal(runs, 1);
    assert.equal(all.filter((r) => r.skipped).length, 7);
    assert.ok((await runLeased(job, async () => { runs += 1; }, { owner: "later", everyMs: 3_600_000 })).skipped, "not due again yet");
  });

  await t.test("a failed job is due again; a lapsed lease can't be given back", async () => {
    const name = `${job}_b`;
    await assert.rejects(runLeased(name, async () => { throw new Error("broke"); }, { owner: "s1", everyMs: 3_600_000 }));
    assert.equal((await prisma.jobLease.findUnique({ where: { name } })).lastError, "broke");
    assert.ok(await claimJob(name, "slow", 0), "claimed with a lease that lapses at once");
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(await claimJob(name, "next"));
    await finishJob(name, { owner: "slow" });
    assert.equal((await prisma.jobLease.findUnique({ where: { name } })).owner, "next");
  });

  await t.test("the pool leaves a read-only server and saves the change once", async () => {
    const pool = new FailoverPool({ connectionString: process.env.DATABASE_URL, max: 3 });
    const table = `failover_${stamp}`;
    await pool.query(`CREATE TABLE ${table} (n int)`);
    try {
      const held = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
      for (const c of held) await c.query("SET default_transaction_read_only = on"); // as after losing the primary role
      held.forEach((c) => c.release());
      await pool.query(`INSERT INTO ${table} VALUES (1)`);
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, 1);
      const c = await pool.connect();
      const { rows: [{ pid }] } = await c.query("SELECT pg_backend_pid() AS pid");
      c.release();
      await prisma.$queryRaw`SELECT pg_terminate_backend(${pid}::int)`;
      assert.equal((await pool.query("SELECT 1 AS one")).rows[0].one, 1, "a broken idle connection isn't noticed by the user");
    } finally { await pool.query(`DROP TABLE ${table}`); await pool.end(); }
  });

  await t.test("uploads are served from the bucket, with ranges and the same caching", async () => {
    s3.objects.set("uploads/upload-9.pdf", { body: Buffer.from("0123456789"), modified: new Date() });
    const whole = await fetch(`${base}/api/uploads/upload-9.pdf`);
    assert.equal(whole.status, 200);
    assert.match(whole.headers.get("content-type"), /pdf/);
    assert.match(whole.headers.get("cache-control"), /^private/);
    assert.equal(await whole.text(), "0123456789");
    const part = await fetch(`${base}/api/uploads/upload-9.pdf`, { headers: { Range: "bytes=2-4" } });
    assert.equal(part.status, 206);
    assert.equal(await part.text(), "234");
    assert.equal((await fetch(`${base}/api/uploads/nothing.pdf`)).status, 404);
    assert.equal((await fetch(`${base}/api/uploads/..%2Fbackups%2Fx`)).status, 404);
  });

  await t.test("health addresses say up or down and nothing more", async () => {
    assert.equal((await fetch(`${base}/health/live`)).status, 200);
    assert.deepEqual(await (await fetch(`${base}/api/health/database`)).json(), { status: "ok" });
    assert.equal((await fetch(`${base}/health/replication`)).status, 404);
    assert.equal((await fetch(`${base}/health/replication`, { headers: { Authorization: "Bearer wrong" } })).status, 404);
    const r = await fetch(`${base}/health/replication`, { headers: { Authorization: "Bearer health-secret" } });
    assert.ok(["ok", "off", "warning", "critical"].includes((await r.json()).status));
  });

  await t.test("only proven staff see infrastructure, and only with two-factor may they act", async () => {
    assert.equal((await call(ws.customer, "GET", "/")).status, 404, "a customer's administrator");
    assert.equal((await call(ws.claimed, "GET", "/")).status, 404, "a staff address nobody proved they own");
    const page = await call(ws.staff, "GET", "/");
    assert.equal(page.status, 200);
    assert.doesNotMatch(JSON.stringify(page.data), new RegExp(`${process.env.BACKUP_ENCRYPTION_KEY}|health-secret|postgres(ql)?://`));
    assert.equal((await call(ws.noMfa, "GET", "/")).data.canAct, false);
    assert.equal((await call(ws.noMfa, "POST", "/actions/check", {})).status, 403);
    assert.equal((await call(ws.customer, "POST", "/actions/check", {})).status, 404);
    assert.equal((await call(ws.staff, "POST", "/actions/backup", {})).status, 400, "needs confirming");
    assert.equal((await call(ws.staff, "POST", "/actions/toString", {})).status, 404);
    assert.equal((await call(ws.staff, "POST", "/actions/check", {})).status, 200);
    assert.equal(await runUnscoped(async () => prisma.auditLog.count({ where: { tenantId: ws.tenant.id, action: "infrastructure.check" } })), 1);
  });
});
