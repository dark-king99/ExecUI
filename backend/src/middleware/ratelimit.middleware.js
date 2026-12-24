/**
 * Sliding-window rate limiter. Attempts are counted in Redis when it is
 * available, so the limit is the same however many copies of the server run.
 * Without Redis each copy counts its own.
 *
 *   router.post("/login", rateLimit({ windowMs: 60_000, max: 10 }), handler);
 *
 * Keys by IP by default; pass keyFn to add e.g. the attempted email so an
 * attacker can't lock everyone out from one address rotating targets.
 */
import crypto from "node:crypto";
import { redis, within } from "../lib/redis.js";

const buckets = new Map(); // key -> number[] (request timestamps)

// Drop stale buckets so a long-lived process doesn't accumulate them.
setInterval(() => {
  const cutoff = Date.now() - 15 * 60_000;
  for (const [key, times] of buckets) {
    if (times[times.length - 1] < cutoff) buckets.delete(key);
  }
}, 5 * 60_000).unref();

// One step in Redis, so two servers can't both let the last attempt through.
// Returns 0 when allowed, otherwise the time of the oldest attempt counted.
const COUNT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  return redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2]
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return '0'`;

function countHere(key, windowMs, max, now) {
  const times = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (times.length >= max) return times[0];
  times.push(now);
  buckets.set(key, times);
  return 0;
}

/** 0 when allowed; otherwise when the oldest counted attempt happened. */
function count(key, windowMs, max, now) {
  const shared = redis();
  if (!shared) return countHere(key, windowMs, max, now);
  // Hashed: keys can hold an email address.
  const name = `execui:limit:${crypto.createHash("sha256").update(key).digest("hex").slice(0, 40)}`;
  return within(shared.eval(COUNT, { keys: [name], arguments: [String(now), String(windowMs), String(max), crypto.randomUUID()] }))
    .then(Number)
    .catch(() => countHere(key, windowMs, max, now));
}

export function rateLimit({ windowMs = 60_000, max = 30, keyFn, message } = {}) {
  return (req, res, next) => {
    const ip = req.ip ?? req.headers["x-forwarded-for"] ?? "unknown";
    const key = `${req.path}|${keyFn ? keyFn(req) : ip}`;
    const now = Date.now();

    const decide = (oldest) => {
      if (!oldest) return next();
      const retryAfter = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        message: message ?? `Too many attempts — try again in ${retryAfter}s.`,
        status: 429,
      });
    };
    const oldest = count(`${max}|${windowMs}|${key}`, windowMs, max, now);
    return typeof oldest === "number" ? decide(oldest) : oldest.then(decide);
  };
}

/** Stricter limiter for credential endpoints: 10/min per IP+email pair. */
export const authRateLimit = rateLimit({
  windowMs: 60_000,
  max: 10,
  keyFn: (req) => `${req.ip}|${String(req.body?.email ?? "").toLowerCase()}`,
  message: "Too many sign-in attempts. Wait a minute and try again.",
});
