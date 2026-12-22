/**
 * A PostgreSQL connection pool that rides out a database failover.
 *
 * When the primary database is replaced, open connections break, new ones are
 * refused for some seconds, and a connection that survived may point at a server
 * that is now read-only. This pool:
 *
 *   • waits for the database to come back (up to DB_FAILOVER_WAIT_MS) instead of
 *     failing at the first refused connection;
 *   • repeats a statement only when that is safe: any statement the server never
 *     started or refused as read-only, and plain SELECTs whose connection broke.
 *     A write whose connection broke may have been saved, so it is reported as an
 *     error and never repeated;
 *   • drops every existing connection when it finds itself on a read-only server,
 *     so the next one goes to the new primary.
 *
 * Statements inside a transaction are never repeated.
 */
import pg from "pg";
import { log } from "./logger.js";

const codeOf = (e) => e?.code ?? e?.cause?.code;
const text = (e) => String(e?.message ?? "");

/** The server refused the connection or the statement, so nothing happened. */
export const neverRan = (e) =>
  ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "57P03", "53300", "25006"].includes(codeOf(e))
  || /timeout exceeded when trying to connect|Connection terminated due to connection timeout/i.test(text(e));

/** The connection broke. The statement may or may not have run. */
export const connectionLost = (e) =>
  ["ECONNRESET", "EPIPE", "ETIMEDOUT", "57P01", "57P02", "08006", "08003", "08000"].includes(codeOf(e))
  || /Connection terminated|Client has encountered a connection error|not queryable|socket hang up/i.test(text(e));

const isSelect = (q) => /^\s*SELECT\b/i.test(typeof q === "string" ? q : q?.text ?? "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class FailoverPool extends pg.Pool {
  constructor({ failoverWaitMs = 10_000, ...options } = {}) {
    // allowExitOnIdle: idle connections alone don't keep a finished script or test alive.
    super({ allowExitOnIdle: true, keepAlive: true, keepAliveInitialDelayMillis: 10_000, connectionTimeoutMillis: 5_000, ...options });
    this.failoverWaitMs = failoverWaitMs;
    this.generation = 0;
    this.born = new WeakMap();
    this.on("connect", (client) => this.born.set(client, this.generation));
    // A connection from before the failover isn't put back into use.
    this.on("release", (_err, client) => {
      if (client && this.born.get(client) !== this.generation) client.end().catch(() => {});
    });
    // An idle connection broke. Without a listener this would be an uncaught error.
    this.on("error", (e) => log.warn("db_idle_connection_lost", { error: e.message, code: e.code }));
  }

  /** Stop using every connection opened so far. */
  recycle(reason) {
    this.generation += 1;
    log.warn("db_connections_recycled", { reason });
    for (let n = this.idleCount; n > 0; n -= 1) {
      super.connect().then((c) => c.release(this.born.get(c) !== this.generation)).catch(() => {});
    }
  }

  async persist(safeToRepeat, attempt) {
    const until = Date.now() + this.failoverWaitMs;
    for (let wait = 100; ; wait = Math.min(wait * 2, 1000)) {
      try {
        return await attempt();
      } catch (e) {
        if (codeOf(e) === "25006") this.recycle("read-only server");
        if (this.ending || !safeToRepeat(e) || Date.now() + wait > until) throw e;
        await sleep(wait);
      }
    }
  }

  query(q, values, cb) {
    if (typeof values === "function" || typeof cb === "function") return super.query(q, values, cb);
    const safe = isSelect(q) ? (e) => neverRan(e) || connectionLost(e) : neverRan;
    return this.persist(safe, () => super.query(q, values));
  }

  connect(cb) {
    if (cb) return super.connect(cb);
    return this.persist((e) => neverRan(e) || connectionLost(e), () => super.connect());
  }
}
