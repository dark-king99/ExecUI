/**
 * Redis for things every copy of the server must agree on: sign-in limits and
 * live notifications. (Cached answers have their own client in lib/cache.js.)
 *
 * Redis is never required. Without REDIS_URL, or while Redis is unreachable,
 * callers fall back to this process's memory.
 */
import { createClient } from "redis";
import { log } from "./logger.js";

const URL = process.env.REDIS_URL || "";
let client = null;
let subscriber = null;
let restUntil = 0;

const make = (name) => {
  const c = createClient({
    url: URL,
    disableOfflineQueue: name !== "subscriber",
    socket: { connectTimeout: 5000, reconnectStrategy: (n) => Math.min(250 * (n + 1), 5000) },
  });
  let reported = false;
  c.on("error", (err) => {
    if (!reported) log.warn("redis_unavailable", { client: name, error: err.message || err.code });
    reported = true;
  });
  c.on("ready", () => { reported = false; });
  c.connect().catch(() => { /* reported above; it keeps retrying */ });
  return c;
};

export const redisConfigured = () => !!URL;

/** The shared client, or null when Redis can't be used right now. */
export function redis() {
  if (!URL) return null;
  client ??= make("shared");
  return client.isReady && Date.now() >= restUntil ? client : null;
}

/** Fail after `ms` instead of holding a request while Redis hangs, and then leave Redis alone for 5 seconds. */
export function within(promise, ms = 500) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, rej) => { timer = setTimeout(() => { restUntil = Date.now() + 5000; rej(new Error("redis timeout")); }, ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** Receive every message on a channel. Re-subscribes by itself after an outage. */
export function subscribe(channel, onMessage) {
  if (!URL) return;
  subscriber ??= make("subscriber");
  subscriber.subscribe(channel, onMessage).catch((e) => log.warn("redis_subscribe_failed", { channel, error: e.message }));
}

export function closeRedis() {
  for (const c of [client, subscriber]) if (c?.isOpen) c.destroy();
  client = subscriber = null;
}
