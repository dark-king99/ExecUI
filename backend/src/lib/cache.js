/**
 * The application cache.
 *
 * Answers are kept for up to CACHE_TTL_SECONDS (60), in Redis when REDIS_URL is
 * set and otherwise in this process's memory. What makes it safe to use on
 * business data is that an answer is also dropped as soon as the data behind it
 * changes:
 *
 *   • While an answer is being worked out, config/database.js reports every
 *     table it reads (noteRead).
 *   • Every table has a version number per organization, raised by every write
 *     (noteWrite). The answer is stored with the versions it was built from.
 *   • An answer is served only if all of those versions are still current.
 *
 * So nobody has to remember to clear anything, and a change in one
 * organization, or in an unrelated table, leaves other answers in place.
 *
 * Never cached: anything that wrote to the database while being worked out, read
 * another organization's data, used raw SQL, or hit a database error.
 *
 * If Redis is unreachable the app goes to the database as if there were no
 * cache. It does not fall back to memory then: with several servers, one
 * couldn't see another's changes.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { createClient } from "redis";
import { log } from "./logger.js";

const TTL = Math.max(1, Number(process.env.CACHE_TTL_SECONDS) || 60);
const ENABLED = process.env.CACHE_DISABLED !== "true";
const MAX_ENTRY = 512 * 1024;                                            // characters
const MAX_MEMORY = (Number(process.env.CACHE_MEMORY_MB) || 64) * 1024 * 1024; // bytes
const REDIS_TIMEOUT_MS = 500;
const REDIS_REST_MS = 5000; // after a timeout, leave Redis alone this long
const VERSION_TTL = 86_400; // far longer than any answer lives
const PREFIX = "execui";
// A new release may shape answers differently, so it doesn't reuse the old ones.
const RELEASE = (process.env.RAILWAY_GIT_COMMIT_SHA || "dev").slice(0, 12);
const ALL = "*"; // versions for changes not tied to a single organization

// ── Stores ───────────────────────────────────────────────────────────────────
export function memoryStore() {
  const entries = new Map(); // insertion order = least recently used first
  const versions = new Map();
  let bytes = 0;
  const drop = (key) => {
    const e = entries.get(key);
    if (e) { bytes -= e.size; entries.delete(key); }
  };
  const versionsOf = (t) => Object.fromEntries(versions.get(t) ?? []);
  return {
    kind: "memory",
    ready: () => true,
    async read(key, tenantId) {
      const snap = { t: versionsOf(tenantId), g: versionsOf(ALL) };
      const e = key && entries.get(key);
      if (!e) return { entry: null, snap };
      if (e.expires <= Date.now()) { drop(key); return { entry: null, snap }; }
      entries.delete(key); entries.set(key, e);
      return { entry: e.text, snap };
    },
    async write(key, text) {
      drop(key);
      const size = text.length * 2 + 200;
      entries.set(key, { text, size, expires: Date.now() + TTL * 1000 });
      bytes += size;
      for (const oldest of entries.keys()) {
        if (bytes <= MAX_MEMORY) break;
        drop(oldest);
      }
    },
    async bump(pairs) {
      for (const [tenantId, model] of pairs) {
        if (!versions.has(tenantId)) versions.set(tenantId, new Map());
        const v = versions.get(tenantId);
        v.set(model, (v.get(model) ?? 0) + 1);
      }
    },
    async close() { entries.clear(); bytes = 0; },
  };
}

export function redisStore(url) {
  const client = createClient({
    url,
    disableOfflineQueue: true, // fail at once while disconnected, don't pile up
    socket: { connectTimeout: 5000, reconnectStrategy: (n) => Math.min(250 * (n + 1), 5000) },
  });
  // A Redis that hangs is worse than one that is gone: every request would wait
  // for it, several times over. One timeout is enough to go without it a while.
  let restUntil = 0;
  const timed = (promise) => {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, rej) => {
        timer = setTimeout(() => { restUntil = Date.now() + REDIS_REST_MS; rej(new Error("redis timeout")); }, REDIS_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
  };
  let reported = false;
  client.on("error", (err) => {
    if (!reported) log.warn("cache_redis_unavailable", { error: err.message || err.code });
    reported = true;
  });
  client.on("ready", () => { reported = false; log.info("cache_redis_connected"); });
  client.connect().catch(() => { /* reported above; it keeps retrying */ });
  const versionKey = (t) => `${PREFIX}:v:${t}`;
  return {
    kind: "redis",
    ready: () => client.isReady && Date.now() >= restUntil,
    async read(key, tenantId) {
      const [entry, t, g] = await timed(Promise.all([
        key ? client.get(key) : null,
        client.hGetAll(versionKey(tenantId)),
        client.hGetAll(versionKey(ALL)),
      ]));
      return { entry, snap: { t: { ...t }, g: { ...g } } };
    },
    write: (key, text) => timed(client.set(key, text, { expiration: { type: "EX", value: TTL } })),
    async bump(pairs) {
      const multi = client.multi();
      for (const [tenantId, model] of pairs) multi.hIncrBy(versionKey(tenantId), model, 1);
      for (const t of new Set(pairs.map(([tenantId]) => tenantId))) multi.expire(versionKey(t), VERSION_TTL);
      await timed(multi.exec());
    },
    async close() { if (client.isOpen) client.destroy(); },
  };
}

let store = process.env.REDIS_URL ? redisStore(process.env.REDIS_URL) : memoryStore();

/** Swap the store (tests). */
export function useStore(next) { store = next; unsent.clear(); }

export const cacheStatus = () => ({
  store: ENABLED ? store.kind : "off",
  up: ENABLED && store.ready(),
});
export const closeCache = () => store.close().catch(() => {});

// ── Version changes ──────────────────────────────────────────────────────────
// Changes Redis hasn't been told about. Until they're delivered, this server
// doesn't read the cache, so it can't serve an answer it knows may be old.
const unsent = new Map(); // "tenant model" → [tenant, model]

async function deliver(pairs) {
  for (const p of pairs) unsent.set(p.join(" "), p);
  if (!unsent.size) return true;
  if (!store.ready()) return false;
  const batch = [...unsent];
  for (const [k] of batch) unsent.delete(k);
  try {
    await store.bump(batch.map(([, p]) => p));
    return true;
  } catch {
    for (const [k, p] of batch) unsent.set(k, p);
    return false;
  }
}

// A Prisma query doesn't start until something awaits it. Awaiting here starts it
// inside the surrounding context, or its reads and writes would go unrecorded.
const begin = async (fn) => await fn();

const transaction = new AsyncLocalStorage();

/** Record that tables changed. Resolves once no reader can be given the old answer. */
export async function noteWrite(tenantId, models) {
  if (!ENABLED) return;
  const pairs = [...models].map((m) => [tenantId || ALL, m]);
  const open = transaction.getStore();
  // Inside a transaction nobody else sees the change until it commits.
  if (open) { open.push(...pairs); return; }
  await deliver(pairs);
}

/** Run a database transaction, announcing its changes once it has finished. */
export async function inTransaction(run) {
  if (transaction.getStore()) return run();
  const pairs = [];
  try {
    return await transaction.run(pairs, () => begin(run));
  } finally {
    if (pairs.length) await transaction.exit(() => deliver(pairs));
  }
}

// ── Recording what an answer is built from ───────────────────────────────────
const recording = new AsyncLocalStorage();

/** A read happened. `tenantId` is undefined when it wasn't limited to one organization. */
export function noteRead(models, tenantId, isTenantTable) {
  const rec = recording.getStore();
  if (!rec) return;
  if (isTenantTable && tenantId !== rec.tenantId) { rec.skip = true; return; }
  for (const m of models) rec.models.add(m);
}
/** The answer being worked out must not be cached. */
export function skipCache() {
  const rec = recording.getStore();
  if (rec) rec.skip = true;
}
export const isRecording = () => !!recording.getStore();

function absorb(child) {
  const rec = recording.getStore();
  if (!rec) return;
  if (child.skip || child.tenantId !== rec.tenantId) rec.skip = true;
  for (const m of child.models) rec.models.add(m);
}

const signature = (models, snap) => models.map((m) => `${snap.t[m] ?? 0}.${snap.g[m] ?? 0}`).join(",");

/** Stored form: one line naming tables and versions, then the JSON answer. */
function pack(rec, snap, json) {
  const models = [...rec.models].sort();
  return `${models.join(",")}|${signature(models, snap)}\n${json}`;
}
function unpack(entry, snap) {
  if (!entry) return null;
  const cut = entry.indexOf("\n");
  const [names, sig] = entry.slice(0, cut).split("|");
  const models = names ? names.split(",") : [];
  return signature(models, snap) === sig ? { json: entry.slice(cut + 1), models } : null;
}

const keyFor = (kind, tenantId, parts) =>
  `${PREFIX}:${kind}:${RELEASE}:${tenantId}:${crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40)}`;

async function lookup(key, tenantId) {
  if (!ENABLED || !tenantId || !store.ready()) return null;
  if (unsent.size && !(await deliver([]))) return null;
  try {
    const { entry, snap } = await store.read(key, tenantId);
    const found = unpack(entry, snap);
    return { found, snap };
  } catch {
    return null; // Redis trouble: carry on without the cache
  }
}

async function save(key, rec, snap, json) {
  // No tables recorded: nothing could clear the answer early, and it saved no query.
  if (rec.skip || !rec.models.size || json === undefined || json.length > MAX_ENTRY) return;
  try { await store.write(key, pack(rec, snap, json)); } catch { /* next request tries again */ }
}

// ── Caching a query's result ─────────────────────────────────────────────────
const loading = new Map();

/**
 * Work something out once and share it with everyone in the organization.
 *
 * The result must be plain JSON data (dates come back as strings) and must
 * depend only on `params`, never on who is asking. If many people ask at the
 * same moment, the database is asked once.
 */
export async function shared(name, tenantId, params, loader) {
  // Inside a transaction, reads must see that transaction's own changes.
  if (transaction.getStore()) return loader();
  const key = keyFor("q", tenantId, [name, params]);
  const hit = await lookup(key, tenantId);
  if (!hit) return loader();
  if (hit.found) {
    absorb({ tenantId, models: hit.found.models, skip: false });
    return JSON.parse(hit.found.json);
  }
  // Versions are part of the key, so nobody who has just saved a change is
  // handed a load that started before it.
  const flight = `${key} ${JSON.stringify(hit.snap)}`;
  if (!loading.has(flight)) {
    const rec = { tenantId, models: new Set(), skip: false };
    loading.set(flight, (async () => {
      const json = JSON.stringify(await recording.run(rec, () => begin(loader)));
      await save(key, rec, hit.snap, json);
      return { rec, json };
    })().finally(() => loading.delete(flight)));
  }
  const { rec, json } = await loading.get(flight);
  absorb(rec);
  return json === undefined ? undefined : JSON.parse(json);
}

// ── Caching whole API responses ──────────────────────────────────────────────
/**
 * Serve repeated GETs without touching the database. Answers belong to one
 * person (organization, user, role, department and full address), and the
 * permission lookups a route makes are recorded like any other read, so
 * changing someone's role drops their cached answers at once.
 *
 * `allowed(path)` picks the routes; mount it after the sign-in and plan checks.
 */
export function responseCache(allowed) {
  return async (req, res, next) => {
    const user = req.user;
    if (req.method !== "GET" || !user?.tenantId || !user.userId || !allowed(req.path)) return next();
    try {
      const key = keyFor("r", user.tenantId, [user.userId, user.role, user.department ?? null, req.originalUrl]);
      const hit = await lookup(key, user.tenantId);
      if (!hit) return next();
      if (hit.found) {
        res.set("X-Cache", "HIT").type("json").send(hit.found.json);
        return undefined;
      }
      res.set("X-Cache", "MISS");
      const rec = { tenantId: user.tenantId, models: new Set(), skip: false };
      const json = res.json.bind(res);
      let body;
      res.json = (value) => {
        if (res.statusCode === 200) body = value;
        return json(value);
      };
      res.on("finish", () => {
        if (body !== undefined && res.statusCode < 400) save(key, rec, hit.snap, JSON.stringify(body));
      });
      return recording.run(rec, () => next());
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Which API routes may be cached. A list of what's allowed, so a new route is
 * uncached until someone adds it.
 */
const CACHED = /^\/(overview|crm|marketing|network|services|hr|rewards|notifications|messaging|approvals|documents|contracts|helpdesk|users|roles|workflows|reports|organization|account\/(profile|team|notifications))(\/|$)/;
// Pay, credentials, sessions and live streams are always read fresh, and pay and
// credentials are never copied into Redis.
const NEVER = /(payslip|compensation|\/components|\/stream$|session|secret|token|credential|security|\/settings|\/certificate|\/export|\/download|\/search)/i;
export const cacheableRoute = (path) => CACHED.test(path) && !NEVER.test(path);
