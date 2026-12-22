/**
 * Backups kept outside the hosting provider.
 *
 * Replication copies mistakes as faithfully as good data, and the provider's own
 * backups share the provider's fate. So once a day the whole database is
 * exported, encrypted here with BACKUP_ENCRYPTION_KEY, and put in a bucket at
 * another provider (BACKUP_S3_*). Uploaded files are copied there too,
 * encrypted the same way.
 *
 * A backup counts as tested only after it has been restored. With
 * RESTORE_TEST_DATABASE_URL (a PostgreSQL server that is NOT production) the
 * latest backup is restored into a new, empty database there, every table's rows
 * are counted against the numbers taken with the backup, and that database is
 * dropped. Without it the backup is only decrypted and its contents listed.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import prisma from "../../../config/database.js";
import { decryptTo, encryptTo } from "../../../lib/backupFile.js";
import { bucketFrom } from "../../../lib/bucket.js";
import { bucket as files } from "../../../lib/storage.js";
import { log } from "../../../lib/logger.js";
import { runUnscoped } from "../../../lib/tenantContext.js";

const DAY = 86_400_000;
const KEEP_DAYS = () => Math.max(7, Number(process.env.BACKUP_KEEP_DAYS) || 30);

export function backupsConfigured(env = process.env) {
  const missing = ["BACKUP_S3_BUCKET", "BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY", "BACKUP_ENCRYPTION_KEY"].filter((k) => !env[k]?.trim());
  if (!missing.length && env.BACKUP_ENCRYPTION_KEY.trim().length < 32) missing.push("BACKUP_ENCRYPTION_KEY of at least 32 characters");
  return { ok: !missing.length, missing };
}
const store = () => {
  const { ok, missing } = backupsConfigured();
  if (!ok) throw Object.assign(new Error(`Backups aren't set up: ${missing.join(", ")} not set`), { status: 409 });
  return bucketFrom("BACKUP_S3");
};

/** Connection settings for the PostgreSQL tools, kept off the command line. */
function pgEnv(url) {
  const u = new URL(url);
  const env = {
    PATH: process.env.PATH, HOME: os.tmpdir(), LC_ALL: "C",
    PGHOST: decodeURIComponent(u.hostname).replace(/^\[|\]$/g, ""), PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGCONNECT_TIMEOUT: "10",
  };
  if (u.searchParams.get("sslmode")) env.PGSSLMODE = u.searchParams.get("sslmode");
  if (u.searchParams.get("host")) env.PGHOST = u.searchParams.get("host");
  return env;
}

function tool(command, args, env) {
  const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
  const done = new Promise((resolve, reject) => {
    child.on("error", (e) => reject(e.code === "ENOENT" ? new Error(`${command} isn't installed on this server`) : e));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${command} failed: ${err.trim().split("\n").slice(-3).join(" ")}`))));
  });
  done.catch(() => {}); // the caller awaits it; this only avoids a stray warning meanwhile
  return { child, done };
}

const TABLES = `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`;
async function countRows(client) {
  const { rows } = await client.query(TABLES);
  const counts = {};
  for (const { name } of rows) counts[name] = Number((await client.query(`SELECT count(*) AS n FROM ${name}`)).rows[0].n);
  return counts;
}

/** Copy new uploads across, and forget files deleted here more than KEEP_DAYS ago. */
async function copyFiles(dest, dir) {
  if (!files) return null;
  const [source, have, gone] = await Promise.all([files.list(), dest.list("files/"), dest.list("deleted/")]);
  const done = new Set(have.map((o) => o.key.slice(6)));
  const current = new Set(source.map((o) => o.key));
  const marked = new Map(gone.map((o) => [o.key.slice(8), o.modified]));
  let copied = 0;
  for (const { key: name } of source) {
    if (done.has(name)) continue;
    const tmp = path.join(dir, "upload.enc");
    const { size } = await encryptTo(tmp, (await files.get(name)).Body);
    await dest.put(`files/${name}`, () => fs.createReadStream(tmp), size);
    copied += 1;
  }
  for (const name of done) {
    if (current.has(name)) { if (marked.has(name)) await dest.remove(`deleted/${name}`); continue; }
    const since = marked.get(name);
    if (!since) await dest.put(`deleted/${name}`, () => Buffer.from("deleted"), 7);
    else if (Date.now() - since.getTime() > KEEP_DAYS() * DAY) { await dest.remove(`files/${name}`); await dest.remove(`deleted/${name}`); }
  }
  return copied;
}

const workDir = () => fs.promises.mkdtemp(path.join(os.tmpdir(), "execui-backup-"));

export const runBackup = () => runUnscoped(async () => {
  const dest = store();
  const startedAt = new Date();
  const run = await prisma.backupRun.create({ data: { status: "running", startedAt } });
  const dir = await workDir();
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  client.on("error", () => {}); // reported through the query that fails
  try {
    await client.connect();
    // The row counts and the export must see the very same moment.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [{ id: snapshot }] } = await client.query("SELECT pg_export_snapshot() AS id");
    const dump = tool("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", `--snapshot=${snapshot}`], pgEnv(process.env.DATABASE_URL));
    const file = path.join(dir, "database.enc");
    const [written, tableCounts] = await Promise.all([encryptTo(file, dump.child.stdout), countRows(client), dump.done]);
    await client.query("COMMIT");
    const objectKey = `database/${startedAt.toISOString().replace(/[:.]/g, "-")}.enc`;
    await dest.put(objectKey, () => fs.createReadStream(file), written.size);
    const filesCopied = await copyFiles(dest, dir);
    const done = await prisma.backupRun.update({
      where: { id: run.id },
      data: { status: "ok", objectKey, sizeBytes: written.size, sha256: written.sha256, tableCounts, filesCopied, finishedAt: new Date() },
    });
    await forgetOld(dest).catch((e) => log.warn("backup_cleanup_failed", { error: e.message }));
    return done;
  } catch (e) {
    await prisma.backupRun.update({ where: { id: run.id }, data: { status: "failed", error: e.message.slice(0, 500), finishedAt: new Date() } }).catch(() => {});
    throw e;
  } finally {
    await client.end().catch(() => {});
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

/** Delete expired backups, but never the seven newest. */
async function forgetOld(dest) {
  const all = (await dest.list("database/")).sort((a, b) => b.key.localeCompare(a.key));
  const cutoff = Date.now() - KEEP_DAYS() * DAY;
  for (const o of all.slice(7)) if (o.modified.getTime() < cutoff) await dest.remove(o.key);
  await prisma.backupRun.deleteMany({ where: { startedAt: { lt: new Date(cutoff - 60 * DAY) } } });
}

const sameServer = async (url) => {
  const id = "SELECT system_identifier::text AS id FROM pg_control_system()";
  const other = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
  await other.connect();
  try {
    const [{ rows: [a] }, [b]] = await Promise.all([other.query(id), prisma.$queryRaw`SELECT system_identifier::text AS id FROM pg_control_system()`]);
    return a.id === b.id;
  } finally { await other.end(); }
};

/** Download the newest backup (or the one named) and prove it can be used. */
export const verifyBackup = (id) => runUnscoped(async () => {
  const dest = store();
  const run = await prisma.backupRun.findFirst({ where: { status: "ok", ...(id ? { id } : {}) }, orderBy: { startedAt: "desc" } });
  if (!run) throw Object.assign(new Error("There is no finished backup to test"), { status: 409 });
  const target = process.env.RESTORE_TEST_DATABASE_URL?.trim();
  const dir = await workDir();
  const save = (verification, verifyDetail) => prisma.backupRun.update({ where: { id: run.id }, data: { verification, verifyDetail: verifyDetail.slice(0, 500), verifiedAt: new Date() } });
  try {
    const enc = path.join(dir, "database.enc");
    const dump = path.join(dir, "database.dump");
    await pipeline((await dest.get(run.objectKey)).Body, fs.createWriteStream(enc, { mode: 0o600 }));
    await decryptTo(dump, enc);
    const list = tool("pg_restore", ["--list", dump], { PATH: process.env.PATH, LC_ALL: "C" });
    let toc = "";
    list.child.stdout.on("data", (d) => { toc += d; });
    await list.done;
    const tables = (toc.match(/ TABLE DATA /g) ?? []).length;
    const expected = Object.keys(run.tableCounts ?? {}).length;
    if (tables !== expected) throw new Error(`The backup holds ${tables} tables; ${expected} were expected`);
    if (!target) return await save("readable", `Decrypted and lists all ${tables} tables. Not restored: no test database is set up.`);
    if (await sameServer(target)) throw Object.assign(new Error("RESTORE_TEST_DATABASE_URL points at the production database server. Use a separate one."), { status: 409, setup: true });

    const name = `execui_restore_test_${Date.now()}`;
    const admin = new pg.Client({ connectionString: target });
    await admin.connect();
    const started = Date.now();
    try {
      await admin.query(`CREATE DATABASE ${name}`);
      const url = new URL(target);
      url.pathname = `/${name}`;
      await (() => { const r = tool("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", `--dbname=${name}`, dump], pgEnv(url.href)); r.child.stdout.resume(); return r.done; })();
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      const restored = new pg.Client({ connectionString: url.href });
      await restored.connect();
      let counts;
      try { counts = await countRows(restored); } finally { await restored.end(); }
      const wrong = Object.entries(run.tableCounts).filter(([t, n]) => counts[t] !== n).map(([t]) => t);
      if (wrong.length) throw new Error(`Row counts differ after restoring: ${wrong.slice(0, 5).join(", ")}`);
      const rows = Object.values(counts).reduce((a, b) => a + b, 0);
      return await save("restored", `Restored in ${seconds} s: ${expected} tables, ${rows} rows, all counts match.`);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch((e) => log.warn("restore_test_cleanup_failed", { database: name, error: e.message }));
      await admin.end().catch(() => {});
    }
  } catch (e) {
    if (!e.setup) await save("failed", e.message).catch(() => {});
    throw e;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

/** The daily job. */
export async function backupAndVerify() {
  if (!backupsConfigured().ok) return { skipped: "not configured" };
  await runBackup();
  return verifyBackup();
}
