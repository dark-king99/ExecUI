/**
 * Server-side product analytics — provider-agnostic wrapper over PostHog.
 *
 * Honest degradation (like the app's other integrations):
 *   • No POSTHOG_KEY set → every call is a safe no-op; nothing leaves the server.
 *   • Key set            → server events and errors stream to PostHog, so a
 *     backend 5xx shows up next to the user's session/replay — telling you which
 *     ROUTE (not just which screen) needs improvement.
 *
 * Privacy: these are general numbers for SUL TECH. No event says which person or
 * which organization it came from: no user id, no tenant id, no role, no request
 * bodies. Every event is sent as "server". Analytics must never throw into a
 * request path, so every call is wrapped and best-effort.
 *
 * Swapping providers later means changing only this file.
 */
import "dotenv/config";
import { PostHog } from "posthog-node";
import { redactPersonalData } from "./aiSafety.js";
import { log } from "./logger.js";

const KEY = process.env.POSTHOG_KEY;
const HOST = process.env.POSTHOG_HOST;

// The test suite provokes errors on purpose; they don't belong in the project.
const TESTING = !!process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === "test";

if (process.env.NODE_ENV !== "production" && !TESTING && (!KEY || !HOST)) {
  console.warn("Product analytics is off: set POSTHOG_KEY and POSTHOG_HOST in backend/.env to turn it on.");
}

const ENVIRONMENT = process.env.NODE_ENV || "development";

/**
 * Last stop before an event leaves the server: tag where it came from, and take
 * emails, phone numbers and ids out of error messages (database errors can quote
 * the values that failed).
 */
export function beforeSend(event) {
  if (!event) return event;
  const properties = { ...event.properties, environment: ENVIRONMENT, app: "exec-ui-api" };
  if (Array.isArray(properties.$exception_list)) {
    properties.$exception_list = properties.$exception_list.map((e) => ({ ...e, value: redactPersonalData(e?.value) }));
  }
  if (properties.$exception_message) properties.$exception_message = redactPersonalData(properties.$exception_message);
  return { ...event, properties };
}

let client = null;

export function analyticsEnabled() {
  return !!KEY && !!HOST && !TESTING;
}

function getClient() {
  if (!analyticsEnabled()) return null;
  if (client) return client;
  try {
    client = new PostHog(KEY, {
      host: HOST,
      flushAt: 20,
      flushInterval: 10_000,
      enableExceptionAutocapture: true, // uncaught exceptions and rejections
      before_send: beforeSend,
    });
    log.info?.("analytics_enabled", { host: HOST });
  } catch (err) {
    log.warn?.("analytics_init_failed", { error: String(err?.message || err).slice(0, 200) });
    client = null;
  }
  return client;
}

/** Connect at boot, so errors thrown before the first request are reported too. */
export function startAnalytics() {
  return !!getClient();
}

/**
 * Run a request inside the browser session that sent it. Only SUL TECH staff
 * browsers send a session id (frontend/src/lib/analytics.js), so an error they
 * hit can be opened next to their recording. Nobody else's requests are linked.
 */
export function withAnalyticsContext({ sessionId }, fn) {
  let c = null;
  try {
    c = sessionId ? getClient() : null;
  } catch { /* analytics never blocks a request */ }
  return c ? c.withContext({ sessionId: String(sessionId) }, fn) : fn();
}

const SERVER = "server"; // every event's sender: never a person or an organization
const NO_PROFILE = { $process_person_profile: false };

/** Fire a named event. Never pass a name, an id or anything a customer typed. */
export async function capture(event, properties = {}) {
  try {
    getClient()?.capture({ distinctId: SERVER, event, properties: { ...properties, ...NO_PROFILE } });
  } catch {
    /* never break the caller */
  }
}

/**
 * The route an error happened on, as a pattern ("GET /api/crm/deals/:id") so one
 * bug is one issue, and no ids, tokens or query strings are sent.
 */
export function routeOf(req) {
  if (!req) return undefined;
  const path = req.route?.path && typeof req.route.path === "string"
    ? `${req.baseUrl || ""}${req.route.path === "/" ? "" : req.route.path}`
    : String(req.originalUrl || "").split("?")[0];
  const clean = path.split("/").map((part) => (/^:/.test(part) || !/\d/.test(part) && part.length < 32 ? part : ":id")).join("/");
  return `${req.method} ${clean}`;
}

/** Report a server error with its route, status and request number. */
export async function captureError(error, ctx = {}) {
  try {
    getClient()?.captureException(error, SERVER, { ...ctx, ...NO_PROFILE });
  } catch {
    /* never break the caller */
  }
}

/** Report a failed request. Shared by the error middleware and routes that answer for themselves. */
export function captureRequestError(error, req, status) {
  return captureError(error, { route: routeOf(req), status, requestId: req?.id });
}

const lastReport = new Map();
const JOB_REPORT_EVERY_MS = 10 * 60_000;

/**
 * Catch handler for a background job: logs every failure, and reports it at most
 * once per ten minutes per job, because some jobs run every five seconds.
 */
export const jobFailed = (job) => (error) => {
  log.error("background_job_failed", { job, error: error?.message });
  const now = Date.now();
  if (now - (lastReport.get(job) ?? -Infinity) < JOB_REPORT_EVERY_MS) return false;
  lastReport.set(job, now);
  captureError(error, { job });
  return true;
};

/** Flush buffered events on graceful shutdown so nothing is lost. */
export async function shutdownAnalytics() {
  try {
    if (client) await client.shutdown();
  } catch {
    /* ignore */
  }
}
