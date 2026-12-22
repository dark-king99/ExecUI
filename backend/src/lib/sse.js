/**
 * Server-Sent Events hub for real-time notifications. notify()/notifyMany()
 * publish here after writing to the DB, so a connected client's bell updates
 * instantly instead of waiting for the next poll.
 *
 * Each copy of the server knows only the people connected to it, so an event is
 * delivered here and also passed to the other copies through Redis. Without
 * Redis, people on another copy see it at their next poll.
 */
import { INSTANCE_ID } from "./instance.js";
import { redis, subscribe } from "./redis.js";

const CHANNEL = "execui:live";
const clients = new Map(); // userId -> Set<res>

export function addClient(userId, res) {
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(res);
}

export function removeClient(userId, res) {
  const set = clients.get(userId);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) clients.delete(userId);
}

/** Push an event to every open connection a user has (multi-tab safe). */
export function publish(userId, event, data = {}) {
  deliver(userId, event, data);
  redis()?.publish(CHANNEL, JSON.stringify({ from: INSTANCE_ID, userId, event, data })).catch(() => {});
}

/** Start receiving events published by the other copies of the server. */
export function startLiveEvents() {
  subscribe(CHANNEL, (message) => {
    try {
      const { from, userId, event, data } = JSON.parse(message);
      if (from !== INSTANCE_ID) deliver(userId, event, data);
    } catch { /* not one of ours */ }
  });
}

/** End every open stream. Browsers reconnect by themselves, to a running copy. */
export function closeStreams() {
  for (const set of clients.values()) for (const res of set) res.end();
}

function deliver(userId, event, data) {
  const set = clients.get(userId);
  if (!set?.size) return;
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try { res.write(frame); } catch { removeClient(userId, res); }
  }
}

export function publishMany(userIds, event, data = {}) {
  for (const id of new Set(userIds)) publish(id, event, data);
}

/** Express handler that upgrades the response into an SSE stream. */
export function sseHandler(req, res) {
  const userId = req.user.userId;
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // don't let reverse proxies buffer the stream
  });
  res.write(`event: connected\ndata: {}\n\n`);
  addClient(userId, res);

  // Heartbeat keeps intermediaries from closing the idle connection.
  // It also closes the stream once the person is suspended or signed out.
  const beat = setInterval(async () => {
    const ok = req.stillSignedIn ? await req.stillSignedIn().catch(() => true) : true;
    if (!ok) { res.end(); return; }
    try { res.write(`: ping\n\n`); } catch { /* handled by close */ }
  }, 25_000);

  req.on("close", () => {
    clearInterval(beat);
    removeClient(userId, res);
  });
}
