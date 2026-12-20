/** Public endpoints: at most `max` requests a window, per key and per instance. */
const hits = new Map();
export function limited(key, max, windowMs = 60_000, now = Date.now()) {
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 50_000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return arr.length > max;
}
export const resetLimits = () => hits.clear();
