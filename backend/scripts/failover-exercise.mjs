/**
 * Failure exercise. Builds a throwaway copy of the whole system on this machine
 * and breaks it on purpose, under load, measuring what users would notice:
 *
 *   load → edge (health-checked) → 2 copies of ExecUI → database router → primary + standby PostgreSQL
 *                                                     ↘ Redis, object storage
 *
 * The router and the promotion rule stand in for the database cluster's own
 * leader election (HAProxy and Patroni on Railway). So this measures how ExecUI
 * behaves during a failover, not how fast Railway performs one. Repeat the
 * drills in docs/infrastructure on a Railway test environment for that.
 *
 * Needs PostgreSQL's server programs and Docker (for Redis). Uses its own ports
 * and a temporary folder; it never touches the database in .env.
 *
 *   node scripts/failover-exercise.mjs [results.json]
 */
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import bcrypt from "bcrypt";
import pg from "pg";
import { fakeS3 } from "../test/support/fakeS3.mjs";

const run = promisify(execFile);
const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = process.env.PG_BIN || fs.readdirSync("/usr/lib/postgresql").sort((a, b) => b - a).map((v) => `/usr/lib/postgresql/${v}/bin`)[0];
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "execui-failover-"));
const PORTS = { a: 56401, b: 56402, restore: 56403, router: 56410, redis: 56420, app1: 56431, app2: 56432, edge: 56440 };
const REDIS = `execui-failover-redis-${process.pid}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, test, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await Promise.resolve().then(test).catch(() => false)) return;
    if (Date.now() > end) throw new Error(`Gave up waiting: ${what}`);
    await sleep(100);
  }
};
const say = (s) => console.log(s);

// ── PostgreSQL ───────────────────────────────────────────────────────────────
const dirOf = (n) => path.join(ROOT, n);
const urlOf = (port, db = "postgres") => `postgresql://postgres@127.0.0.1:${port}/${db}`;
const ctl = (n, ...args) => run(`${BIN}/pg_ctl`, ["-D", dirOf(n), "-w", "-t", "30", ...args]);
const startPg = (n) => new Promise((resolve, reject) => {
  const c = spawn(`${BIN}/pg_ctl`, ["-D", dirOf(n), "-w", "-l", path.join(ROOT, `${n}.log`), "start"], { stdio: "ignore" });
  c.on("exit", (code) => (code ? reject(new Error(`${n} did not start: ${fs.readFileSync(path.join(ROOT, `${n}.log`), "utf8").slice(-500)}`)) : resolve()));
});
async function ask(port, sql, db = "postgres") {
  const c = new pg.Client({ connectionString: urlOf(port, db), connectionTimeoutMillis: 1000, query_timeout: 2000 });
  c.on("error", () => {});
  await c.connect();
  try { return (await c.query(sql)).rows; } finally { c.end().catch(() => {}); }
}
const conf = (n) => fs.appendFileSync(path.join(dirOf(n), "postgresql.conf"), `
port = ${PORTS[n]}
listen_addresses = '127.0.0.1'
unix_socket_directories = '${ROOT}'
wal_log_hints = on
wal_keep_size = 256MB
hot_standby = on
max_connections = 150
`);
const initdb = (n) => run(`${BIN}/initdb`, ["-D", dirOf(n), "-U", "postgres", "-A", "trust", "--no-sync"]);
const follow = (n, leader) => {
  fs.writeFileSync(path.join(dirOf(n), "standby.signal"), "");
  fs.writeFileSync(path.join(dirOf(n), "postgresql.auto.conf"), `primary_conninfo = 'host=127.0.0.1 port=${PORTS[leader]} user=postgres application_name=${n}'\n`);
};

// ── Database router and promotion rule (stand-ins for HAProxy and Patroni) ───
const cluster = { leader: "a", target: null, sockets: new Set(), cut: false, auto: true, promotions: 0, misses: 0, stop: false };
const router = net.createServer((c) => {
  if (cluster.cut || !cluster.target) { c.destroy(); return; }
  const up = net.connect(PORTS[cluster.target], "127.0.0.1");
  for (const [x, y] of [[c, up], [up, c]]) { x.pipe(y); x.on("error", () => y.destroy()); x.on("close", () => { y.destroy(); cluster.sockets.delete(x); }); cluster.sockets.add(x); }
});
const dropAll = () => { for (const s of cluster.sockets) s.destroy(); };
const isPrimary = (n) => ask(PORTS[n], "SELECT NOT pg_is_in_recovery() AS yes").then((r) => r[0].yes, () => false);
async function manage() {
  while (!cluster.stop) {
    const n = cluster.leader;
    if (await isPrimary(n)) { cluster.misses = 0; cluster.target = n; }
    else if ((cluster.misses += 1) === 3) {
      cluster.target = null; dropAll();
      const next = n === "a" ? "b" : "a";
      const standby = await ask(PORTS[next], "SELECT pg_is_in_recovery() AS yes").catch(() => null);
      if (cluster.auto && standby?.[0].yes) { await ctl(next, "promote"); cluster.leader = next; cluster.promotions += 1; cluster.misses = 0; }
      else cluster.misses = 0;
    }
    await sleep(500);
  }
}
const synced = (leader) => until("standby caught up", async () => {
  const [r] = await ask(PORTS[leader], "SELECT state, pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)::float8 AS behind FROM pg_stat_replication");
  return r?.state === "streaming" && r.behind < 200_000;
});

// ── ExecUI ───────────────────────────────────────────────────────────────────
const s3 = await fakeS3();
const blank = Object.fromEntries(fs.existsSync(path.join(BACKEND, ".env"))
  ? [...fs.readFileSync(path.join(BACKEND, ".env"), "utf8").matchAll(/^([A-Z_0-9]+)=/gm)].map((m) => [m[1], ""]) : []);
const DB = "execui_exercise";
const appEnv = {
  ...blank, PATH: `${BIN}:${process.env.PATH}`, HOME: ROOT, NODE_ENV: "production", LOG_LEVEL: "warn",
  DATABASE_URL: urlOf(PORTS.router, DB), REDIS_URL: `redis://127.0.0.1:${PORTS.redis}`, STORAGE_DIR: path.join(ROOT, "uploads"),
  JWT_SECRET: crypto.randomBytes(32).toString("hex"), JWT_ACCESS_SECRET: "x".repeat(40), JWT_REFRESH_SECRET: "y".repeat(40), SECRETS_KEY: "z".repeat(40),
  RATE_LIMIT_PER_MIN: "1000000", DRAIN_SECONDS: "10", EXPECT_DATABASE_STANDBY: "true", HEALTH_TOKEN: "exercise-token",
  ...s3.env("S3", "uploads"), ...s3.env("BACKUP_S3", "backups"), BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
  RESTORE_TEST_DATABASE_URL: urlOf(PORTS.restore),
};
const apps = {};
function startApp(n) {
  const out = fs.openSync(path.join(ROOT, `${n}.log`), "a");
  const child = spawn(process.execPath, ["src/server.js"], { cwd: BACKEND, env: { ...appEnv, PORT: String(PORTS[n]), RAILWAY_REPLICA_ID: `${n}-${Date.now()}` }, stdio: ["ignore", out, out] });
  apps[n] = child;
  child.gone = new Promise((r) => child.on("exit", r));
  return until(`${n} ready`, async () => (await fetch(`http://127.0.0.1:${PORTS[n]}/health/ready`)).ok, 60_000);
}

// ── Edge: sends requests only to copies that say they are ready ──────────────
const healthy = { app1: false, app2: false };
const checkEdge = () => Promise.all(Object.keys(healthy).map(async (n) => {
  healthy[n] = await fetch(`http://127.0.0.1:${PORTS[n]}/health/ready`, { signal: AbortSignal.timeout(2500) }).then((r) => r.ok, () => false);
}));
let turn = 0;
const edge = http.createServer((req, res) => {
  const pick = Object.keys(healthy).filter((n) => healthy[n]);
  const list = pick.length ? pick : Object.keys(healthy); // like a load balancer with nothing healthy: try anyway
  const n = list[(turn += 1) % list.length];
  const up = http.request({ host: "127.0.0.1", port: PORTS[n], path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  req.pipe(up);
});

// ── Load ─────────────────────────────────────────────────────────────────────
let token = "";
const base = `http://127.0.0.1:${PORTS.edge}`;
const api = async (method, p, body, headers = {}) => {
  const form = body instanceof FormData;
  const r = await fetch(base + p, { method, headers: { Authorization: `Bearer ${token}`, ...(body && !form ? { "Content-Type": "application/json" } : {}), ...headers }, body: form ? body : body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  return { status: r.status, headers: r.headers, data: await r.text().then((t) => { try { return JSON.parse(t); } catch { return t; } }) };
};
const load = { on: true, results: [], saved: new Set(), seq: 0 };
async function person(write) {
  while (load.on) {
    const at = Date.now();
    const name = `dev-${(load.seq += 1)}`;
    const r = await (write ? api("POST", "/api/network/devices", { hostname: name, device_type: "router", ip_address: "10.0.0.1" }) : api("GET", "/api/account/profile")).catch((e) => ({ status: 0, data: e.message }));
    const good = r.status >= 200 && r.status < 300;
    if (write && good) load.saved.add(name);
    load.results.push({ at, ms: Date.now() - at, good, status: r.status, write });
    await sleep(good ? 60 : 200);
  }
}
/** What the load saw from `from` until now. */
function seen(from) {
  const rows = load.results.filter((r) => r.at >= from);
  const bad = rows.filter((r) => !r.good);
  const firstBad = bad.length ? Math.min(...bad.map((r) => r.at)) : null;
  const lastBad = bad.length ? Math.max(...bad.map((r) => r.at + r.ms)) : null;
  return {
    requests: rows.length, failed: bad.length, failedReads: bad.filter((r) => !r.write).length,
    statuses: Object.fromEntries([...new Set(bad.map((r) => r.status))].map((s) => [s, bad.filter((r) => r.status === s).length])),
    secondsWithFailures: firstBad ? +((lastBad - firstBad) / 1000).toFixed(1) : 0,
    slowestSeconds: +(Math.max(0, ...rows.map((r) => r.ms)) / 1000).toFixed(1),
  };
}
const savedInDb = async () => new Set((await ask(PORTS[cluster.leader], `SELECT hostname AS name FROM "NetworkDevice"`, DB)).map((r) => r.name));
/** Changes confirmed to users that the database doesn't have, not counting any reported before. */
const missing = new Set();
const lost = async () => {
  const have = await savedInDb();
  const now = [...load.saved].filter((n) => !have.has(n) && !missing.has(n));
  now.forEach((n) => missing.add(n));
  return now.length;
};

const report = [];
async function drill(name, fn) {
  const from = Date.now();
  try {
    const measured = await fn(from);
    report.push({ name, passed: true, ...measured });
  } catch (e) { report.push({ name, passed: false, error: e.message }); }
  const r = report.at(-1);
  say(`${r.passed ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify({ ...r, name: undefined, passed: undefined })}`);
}
const must = (cond, message) => { if (!cond) throw new Error(message); };

// Used from this process for the job and backup drills.
Object.assign(process.env, appEnv, { NODE_ENV: "test" });

let edgeTimer;
try {
  say("Building the test system…");
  await Promise.all([initdb("a"), initdb("restore"), run("docker", ["run", "-d", "--rm", "--name", REDIS, "-p", `127.0.0.1:${PORTS.redis}:6379`, "redis:7-alpine"])]);
  conf("a"); conf("restore");
  await Promise.all([startPg("a"), startPg("restore")]);
  await run(`${BIN}/pg_basebackup`, ["-D", dirOf("b"), "-h", "127.0.0.1", "-p", String(PORTS.a), "-U", "postgres", "-R", "-c", "fast"]);
  fs.appendFileSync(path.join(dirOf("b"), "postgresql.conf"), `\nport = ${PORTS.b}\n`);
  follow("b", "a");
  await startPg("b");
  await ask(PORTS.a, `CREATE DATABASE ${DB}`);
  await new Promise((r) => router.listen(PORTS.router, "127.0.0.1", r));
  const managing = manage();
  await until("router", () => cluster.target === "a");
  await Promise.all([startApp("app1"), startApp("app2")]); // both migrate an empty database at the same moment
  must((await ask(PORTS.a, `SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NULL`, DB))[0].n === 0, "a migration is unfinished");
  await new Promise((r) => edge.listen(PORTS.edge, "127.0.0.1", r));
  await checkEdge();
  edgeTimer = setInterval(checkEdge, 1000);

  const { default: prisma } = await import("../src/config/database.js");
  const { runUnscoped } = await import("../src/lib/tenantContext.js");
  const user = await runUnscoped(async () => {
    const tenant = await prisma.tenant.create({ data: { name: "Exercise", slug: "exercise", code: "EXERCISE", plan: "executive" } });
    const role = await prisma.role.create({ data: { name: "enterprise_admin", tenantId: tenant.id } });
    return prisma.user.create({ data: { email: "exercise@t.test", firstName: "E", lastName: "T", employeeId: "E1", passwordHash: bcrypt.hashSync("exercise-pass", 4), status: "active", tenantId: tenant.id, roleId: role.id } });
  });
  const signIn = await api("POST", "/api/auth/login", { email: user.email, password: "exercise-pass", employeeId: "E1" });
  token = signIn.data.token;
  must(token, `could not sign in: ${JSON.stringify(signIn.data)}`);
  const people = [person(true), person(true), person(true), person(false), person(false), person(false)];
  await sleep(2000);
  must(seen(0).failed === 0, `the system isn't healthy to begin with: ${JSON.stringify(load.results.filter((r) => !r.good)[0])}`);

  await drill("1. One application server crashes", async (from) => {
    apps.app1.kill("SIGKILL");
    await sleep(4000);
    const s = seen(from);
    must((await api("GET", "/api/account/profile")).status === 200, "the session did not survive");
    must(load.results.slice(-10).every((r) => r.good), "still failing after 4 s");
    await startApp("app1"); await sleep(1500);
    return { ...s, savedChangesLost: await lost() };
  });

  await drill("2. Planned restart of each server (a deployment)", async (from) => {
    for (const n of ["app1", "app2"]) {
      // The edge isn't warned: it finds out at its next health check.
      const before = apps[n]; before.kill("SIGTERM");
      await before.gone;
      await startApp(n); await sleep(1200);
    }
    const s = seen(from);
    must(s.failed === 0, `${s.failed} requests failed`);
    return s;
  });

  await drill("3. A job's server dies half-way; another finishes it once", async () => {
    const { claimJob, runLeased } = await import("../src/lib/jobs.js");
    must(await claimJob("drill_job", "dead-server", 3), "could not take the lease");
    let runs = 0;
    const started = Date.now();
    must((await runLeased("drill_job", async () => { runs += 1; }, { owner: "s1", everyMs: 60_000 })).skipped, "ran while another server held it");
    await until("take over", async () => { await Promise.all(["s1", "s2", "s3"].map((owner) => runLeased("drill_job", async () => { runs += 1; await sleep(200); }, { owner, everyMs: 60_000 }))); return runs > 0; });
    const took = ((Date.now() - started) / 1000).toFixed(1);
    await Promise.all(["s1", "s2", "s3"].map((owner) => runLeased("drill_job", async () => { runs += 1; }, { owner, everyMs: 60_000 })));
    must(runs === 1, `ran ${runs} times`);
    return { leaseSeconds: 3, takenOverAfterSeconds: +took, timesRun: runs };
  });

  await drill("4. Redis stops and comes back", async (from) => {
    await run("docker", ["pause", REDIS]);
    await sleep(3000);
    const s = seen(from);
    await run("docker", ["unpause", REDIS]);
    must(s.failed === 0, `${s.failed} requests failed`);
    return s;
  });

  let url;
  await drill("5. Object storage stops: uploads are refused cleanly, not half-saved", async () => {
    const upload = () => { const f = new FormData(); f.append("avatar", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "a.png"); return api("POST", "/api/account/profile/avatar", f); };
    const first = await upload();
    must(first.status === 200, `upload failed: ${JSON.stringify(first.data)}`);
    url = first.data.avatarUrl;
    for (let i = 0; i < 4; i += 1) must((await api("GET", url)).status === 200, "a server can't see the file");
    s3.state.down = true;
    const during = await upload();
    must(during.status === 503, `expected 503, got ${during.status}`);
    s3.state.down = false;
    must((await api("GET", "/api/account/profile")).data.avatarUrl === url, "the record points at a file that was never stored");
    must((await api("GET", url)).status === 200, "the earlier file is gone");
    return { refusedWith: during.status };
  });

  await drill("6. The network to the database drops for 6 seconds: no failover", async (from) => {
    const before = cluster.promotions;
    cluster.cut = true; dropAll(); await sleep(6000); cluster.cut = false;
    await sleep(3000);
    must(load.results.slice(-10).every((r) => r.good), "did not recover");
    must(cluster.promotions === before, "it failed over for a network blip");
    return { ...seen(from), savedChangesLost: await lost() };
  });

  await drill("7. Replication stops: it is reported, and catches up afterwards", async () => {
    await synced("a");
    const ask2 = async () => { const r = await fetch(`http://127.0.0.1:${PORTS.app1}/health/replication`, { headers: { Authorization: "Bearer exercise-token" } }); return { status: r.status, ...(await r.json()) }; };
    const before = await ask2();
    must(before.status === "ok", `before: ${JSON.stringify(before)}`);
    await ctl("b", "stop", "-m", "fast");
    await sleep(1000);
    const during = await ask2();
    must(during.status === "critical", `during: ${JSON.stringify(during)}`);
    await startPg("b");
    const t = Date.now(); await synced("a");
    return { reported: during.detail, caughtUpAfterSeconds: +((Date.now() - t) / 1000).toFixed(1) };
  });

  await drill("8. The primary database server crashes: automatic failover", async (from) => {
    const before = cluster.promotions;
    await ctl("a", "stop", "-m", "immediate");
    await until("promotion", () => cluster.promotions === before + 1 && cluster.target === "b");
    const promotedAfter = +((Date.now() - from) / 1000).toFixed(1);
    await until("writes working", () => load.results.slice(-12).every((r) => r.good) && load.results.at(-1).at > from + promotedAfter * 1000);
    await sleep(2000);
    must((await api("GET", "/api/account/profile")).status === 200, "the session did not survive");
    const s = seen(from);
    const lostRows = await lost();
    must(s.secondsWithFailures <= 60, "over a minute");
    return { promotedAfterSeconds: promotedAfter, ...s, savedChangesLost: lostRows };
  });

  await drill("9. The failed primary returns: it rejoins as standby and overwrites nothing", async (from) => {
    const rows = (await savedInDb()).size;
    await startPg("a"); await ctl("a", "stop", "-m", "fast"); // finish crash recovery, off the network path: the router never uses it
    await run(`${BIN}/pg_rewind`, ["-D", dirOf("a"), "--source-server", urlOf(PORTS.b)]);
    fs.writeFileSync(path.join(dirOf("a"), "postgresql.conf"), fs.readFileSync(path.join(dirOf("a"), "postgresql.conf"), "utf8") + `\nport = ${PORTS.a}\n`);
    follow("a", "b");
    await startPg("a");
    await synced("b");
    must(!(await isPrimary("a")), "two primaries");
    const refused = await ask(PORTS.a, `INSERT INTO "InfraEvent" VALUES ('x','x','x','x')`, DB).then(() => false, (e) => e.code === "25006");
    must(refused, "the old primary accepts changes");
    must((await savedInDb()).size >= rows, "rows disappeared");
    return { ...seen(from), oldPrimaryRefusesChanges: refused };
  });

  await drill("10. Controlled failback to the original server", async (from) => {
    cluster.auto = false;
    const before = load.saved.size;
    await ctl("b", "stop", "-m", "fast"); // a clean stop sends everything to the standby first
    await ctl("a", "promote"); cluster.leader = "a"; cluster.promotions += 1; cluster.misses = 0;
    await until("writes working", () => cluster.target === "a" && load.saved.size > before + 20);
    follow("b", "a"); await startPg("b"); await synced("a");
    cluster.auto = true;
    await sleep(1000);
    const lostRows = await lost();
    must(lostRows === 0, `${lostRows} changes lost in a planned switch`);
    return { ...seen(from), savedChangesLost: lostRows, standbyAgain: true };
  });

  await drill("11. Encrypted backup, restored on a separate server; a damaged one is refused", async () => {
    const { runBackup, verifyBackup } = await import("../src/modules/platform/infrastructure/backups.js");
    const t = Date.now();
    const b = await runBackup();
    const backupSeconds = +((Date.now() - t) / 1000).toFixed(1);
    const v = await verifyBackup(b.id);
    must(v.verification === "restored", v.verifyDetail);
    must(b.filesCopied >= 1, "uploaded files were not copied");
    const stored = s3.objects.get(`backups/${b.objectKey}`);
    must(!stored.body.includes("exercise@t.test") && !stored.body.includes("PGDMP"), "the backup is readable without the key");
    // The "Railway is lost" steps from the runbook, with the real scripts.
    fs.writeFileSync(path.join(ROOT, "b.enc"), stored.body);
    const env = { ...appEnv, ...s3.env("S3", "elsewhere") };
    await run(process.execPath, ["scripts/open-backup.mjs", path.join(ROOT, "b.enc"), path.join(ROOT, "b.dump")], { cwd: BACKEND, env });
    await ask(PORTS.restore, "CREATE DATABASE elsewhere");
    await run(`${BIN}/pg_restore`, ["--no-owner", "--no-privileges", "--exit-on-error", `--dbname=${urlOf(PORTS.restore, "elsewhere")}`, path.join(ROOT, "b.dump")]);
    must((await ask(PORTS.restore, `SELECT 1 FROM "User" WHERE email = 'exercise@t.test'`, "elsewhere")).length === 1, "the account isn't in the restored database");
    await run(process.execPath, ["scripts/restore-files.mjs"], { cwd: BACKEND, env });
    const name = url.split("/").pop();
    must(s3.objects.get(`elsewhere/${name}`)?.body.equals(s3.objects.get(`uploads/${name}`).body), "the uploaded file didn't come back identical");
    stored.body[Math.floor(stored.body.length / 2)] ^= 1;
    const refused = await verifyBackup(b.id).then(() => false, () => true);
    must(refused, "a damaged backup was accepted");
    must(!(await ask(PORTS.restore, "SELECT 1 FROM pg_database WHERE datname LIKE 'execui_restore%'")).length, "the test database was left behind");
    return { backupSeconds, sizeKB: Math.round(b.sizeBytes / 1024), restore: v.verifyDetail, damagedBackupRefused: refused, rebuiltElsewhere: true };
  });

  load.on = false;
  await Promise.all(people);
  cluster.stop = true; await managing;
  const have = await savedInDb();
  const total = seen(0);
  say(`\nWhole exercise: ${total.requests} requests, ${total.failed} failed; ${load.saved.size} changes confirmed to users, ${[...load.saved].filter((n) => !have.has(n)).length} lost`);
  const file = process.argv[2];
  if (file) fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), report, total, confirmed: load.saved.size }, null, 2));
} catch (e) {
  console.error("Exercise stopped:", e.message);
  report.push({ passed: false });
  for (const n of ["app1", "app2"]) if (fs.existsSync(path.join(ROOT, `${n}.log`))) console.error(`${n}:`, fs.readFileSync(path.join(ROOT, `${n}.log`), "utf8").slice(-1500));
} finally {
  load.on = false; cluster.stop = true; clearInterval(edgeTimer);
  for (const c of Object.values(apps)) c.kill("SIGKILL");
  await Promise.allSettled([...["a", "b", "restore"].map((n) => ctl(n, "stop", "-m", "immediate")), run("docker", ["rm", "-f", REDIS])]);
  if (process.env.KEEP !== "1") fs.rmSync(ROOT, { recursive: true, force: true }); else say(ROOT);
  process.exit(report.every((r) => r.passed) ? 0 : 1);
}
