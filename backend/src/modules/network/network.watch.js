/**
 * Service health: ExecUI requests each listed address every five minutes and
 * keeps the result by day. Two failures in a row raise an alert, which closes
 * itself when the service answers again. A certificate close to expiry raises
 * one too. Only public https:// addresses: this server must never be turned on
 * its own network, so requests go through the guarded lookup in safeHttp.js.
 */
import https from "https";
import prisma from "../../config/database.js";
import { runUnscoped } from "../../lib/tenantContext.js";
import { NotFoundError, ValidationError } from "../../lib/errors.js";
import { checkWebhookUrl, guardedLookup } from "../../lib/safeHttp.js";
import { log } from "../../lib/logger.js";
import { jobFailed } from "../../lib/analytics.js";
import { announceAlert } from "./network.announce.js";

const DAY = 86_400_000;
const EVERY_MS = 5 * 60_000;
const MAX_SERVICES = 50;
const CERT_WARN_DAYS = 21;
const dayOf = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

const REASON = { ENOTFOUND: "The address couldn't be found", ECONNREFUSED: "The connection was refused", ECONNRESET: "The connection was dropped", CERT_HAS_EXPIRED: "Its certificate has expired", EPRIVATE: "The address is on a private network" };

/** One request: { ok, latencyMs, error, certExpiresAt }. Never throws. */
export function probe(url, timeoutMs = 10_000) {
  return new Promise((resolve) => {
    const started = Date.now();
    let certExpiresAt = null;
    const done = (ok, error = null) => resolve({ ok, error, latencyMs: Date.now() - started, certExpiresAt });
    try {
      const req = https.request(checkWebhookUrl(url), { method: "GET", agent: false, lookup: guardedLookup, timeout: timeoutMs, headers: { "User-Agent": "ExecUI-Health/1" } }, (res) => {
        const status = res.statusCode ?? 0;
        res.destroy(); // the answer is enough; the page isn't read
        // Asking for a sign-in is an answer. A missing page or a server error isn't.
        done(status < 400 || status === 401 || status === 403, status < 400 || status === 401 || status === 403 ? null : `It answered with error ${status}`);
      });
      req.on("socket", (s) => s.once("secureConnect", () => { const to = new Date(s.getPeerCertificate()?.valid_to); if (!Number.isNaN(to.getTime())) certExpiresAt = to; }));
      req.on("timeout", () => req.destroy(Object.assign(new Error("It took longer than 10 seconds to answer"), { plain: true })));
      req.on("error", (e) => done(false, e.plain ? e.message : REASON[e.code] ?? `The request failed (${e.code ?? "unknown error"})`));
      req.end();
    } catch (e) { done(false, e.message); }
  });
}

// ── Alerts ───────────────────────────────────────────────────────────────────
async function setAlert(tenantId, kind, wanted) {
  const open = await prisma.networkAlert.findFirst({ where: { tenantId, kind, status: { not: "resolved" } } });
  if (wanted && !open) {
    await prisma.networkAlert.create({ data: { tenantId, kind, status: "open", ...wanted } });
    announceAlert(tenantId, { severity: wanted.severity, title: wanted.title, text: wanted.message, link: "/network/performance/health" });
  } else if (!wanted && open) {
    await prisma.networkAlert.update({ where: { id: open.id }, data: { status: "resolved", resolvedAt: new Date() } });
  }
}

async function record(s, r, now) {
  const failures = r.ok ? 0 : s.failures + 1;
  const certExpiresAt = r.certExpiresAt ?? s.certExpiresAt;
  const { count } = await prisma.networkService.updateMany({
    where: { id: s.id, url: s.url }, // deleted or pointed elsewhere while we asked: drop the result
    data: { status: r.ok ? "up" : failures > 1 || s.status === "down" ? "down" : s.status, failures, lastLatencyMs: r.ok ? r.latencyMs : null, lastError: r.error, certExpiresAt },
  });
  if (!count) return;
  const add = { checks: 1, failed: r.ok ? 0 : 1, latencyMs: r.ok ? r.latencyMs : 0 };
  const key = { serviceId: s.id, day: dayOf(now) };
  await prisma.networkServiceDay.upsert({
    where: { serviceId_day: key }, create: { ...key, tenantId: s.tenantId, ...add },
    update: { checks: { increment: 1 }, failed: { increment: add.failed }, latencyMs: { increment: add.latencyMs } },
  });
  if (r.ok || failures > 1) await setAlert(s.tenantId, `service:${s.id}`, r.ok ? null : { severity: "critical", title: `${s.name} is down`, message: `${r.error}. Address: ${s.url}` });
  if (certExpiresAt) {
    const left = Math.ceil((certExpiresAt - now) / DAY);
    await setAlert(s.tenantId, `cert:${s.id}`, left > CERT_WARN_DAYS ? null : { severity: "warning", title: `The certificate of ${s.name} ${left > 0 ? `expires in ${left} days` : "has expired"}`, message: `Renew it before visitors see a security warning. Address: ${s.url}` });
  }
}

/** Check everything that is due. `ask` is replaceable for tests. */
export async function runServiceChecks({ now = new Date(), ask = probe, tenantId } = {}) {
  return runUnscoped(async () => {
    const due = { OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(now.getTime() - EVERY_MS) } }] };
    const rows = await prisma.networkService.findMany({ where: { enabled: true, ...due, ...(tenantId ? { tenantId } : {}) }, orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } }, take: 300 });
    let checked = 0;
    const work = async () => {
      for (let s; (s = rows.shift());) {
        // Claimed, so two servers never check the same service in the same turn.
        const { count } = await prisma.networkService.updateMany({ where: { id: s.id, enabled: true, ...due }, data: { lastCheckedAt: now } });
        if (!count) continue;
        await record(s, await ask(s.url), now).then(() => { checked += 1; }, (e) => log.warn?.("service_check_failed", { serviceId: s.id, error: e.message }));
      }
    };
    await Promise.all(Array.from({ length: 10 }, work));
    return { checked };
  });
}

// ── Screens ──────────────────────────────────────────────────────────────────
function shape({ days, tenantId: _t, ...s }) {
  const [checks, failed, latency] = ["checks", "failed", "latencyMs"].map((k) => days.reduce((n, d) => n + d[k], 0));
  const availability = checks ? +(((checks - failed) / checks) * 100).toFixed(2) : null;
  const allowed = checks * (1 - s.target / 100);
  const state = !s.enabled ? "off" : s.status !== "up" ? s.status : availability != null && availability < s.target ? "below target" : "up";
  return {
    ...s, state, availability, checks, failed, latencyMs: checks > failed ? Math.round(latency / (checks - failed)) : null,
    // How much of the failure the target allows is still unused, in percent.
    budgetLeft: checks ? (allowed ? Math.max(0, Math.round((1 - failed / allowed) * 100)) : failed ? 0 : 100) : null,
    days: days.map((d) => ({ day: d.day, availability: +(((d.checks - d.failed) / d.checks) * 100).toFixed(2) })),
  };
}
const withDays = () => ({ days: { where: { day: { gte: dayOf(new Date(Date.now() - 29 * DAY)) } }, orderBy: { day: "asc" } } });

export const listServices = async (tenantId) => (await prisma.networkService.findMany({ where: { tenantId }, orderBy: { name: "asc" }, include: withDays() })).map(shape);

function clean(body) {
  const out = {};
  if (body.name !== undefined) {
    out.name = String(body.name ?? "").trim().slice(0, 120);
    if (!out.name) throw new ValidationError("Give the service a name");
  }
  if (body.url !== undefined) {
    try { out.url = checkWebhookUrl(body.url).toString().slice(0, 1000); } catch (e) { throw new ValidationError(e.message.replace(/^Webhooks (must|may) use/, "The address $1 use")); }
  }
  if (body.target !== undefined) {
    out.target = Number(body.target);
    if (!(out.target >= 50 && out.target <= 100)) throw new ValidationError("The target is a percentage from 50 to 100");
  }
  if (body.enabled !== undefined) out.enabled = !!body.enabled;
  return out;
}

export async function createService(tenantId, body = {}) {
  if (await prisma.networkService.count({ where: { tenantId } }) >= MAX_SERVICES) throw new ValidationError(`You can watch up to ${MAX_SERVICES} services`);
  const row = await prisma.networkService.create({ data: { ...clean({ name: "", url: "", ...body }), tenantId } });
  // Show a first result without waiting for the next round.
  runServiceChecks({ tenantId }).catch(jobFailed("service_checks"));
  return shape({ ...row, days: [] });
}

async function load(tenantId, id) {
  const s = await prisma.networkService.findFirst({ where: { id: String(id), tenantId } });
  if (!s) throw new NotFoundError("Service not found");
  return s;
}

export async function updateService(tenantId, id, body = {}) {
  const s = await load(tenantId, id);
  const data = clean(body);
  const moved = data.url && data.url !== s.url;
  if (moved) {
    Object.assign(data, { status: "waiting", failures: 0, lastCheckedAt: null, lastLatencyMs: null, lastError: null, certExpiresAt: null });
    await prisma.networkServiceDay.deleteMany({ where: { tenantId, serviceId: s.id } }); // another address, another record
  }
  if (moved || data.enabled === false) for (const k of ["service", "cert"]) await setAlert(tenantId, `${k}:${s.id}`, null);
  return shape(await prisma.networkService.update({ where: { id: s.id }, data, include: withDays() }));
}

export async function deleteService(tenantId, id) {
  const s = await load(tenantId, id);
  for (const k of ["service", "cert"]) await setAlert(tenantId, `${k}:${s.id}`, null);
  await prisma.networkService.delete({ where: { id: s.id } });
  return { deleted: true };
}

let timer = null;
let running = false;
export function startServiceWatch() {
  if (timer || process.env.NETWORK_SCHEDULER === "off") return timer;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    runServiceChecks().catch(jobFailed("service_checks")).finally(() => { running = false; });
  }, 60_000);
  timer.unref?.();
  return timer;
}
export function stopServiceWatch() { clearInterval(timer); timer = null; }
