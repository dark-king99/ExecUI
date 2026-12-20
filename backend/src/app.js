import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import rateLimit from "express-rate-limit";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import { errorHandler } from "./middleware/error.middleware.js";
import { startAnalytics } from "./lib/analytics.js";
import { requestLogger } from "./lib/logger.js";
import {
  sanitizeInput, enforceJsonContentType, concurrencyLimiter, requestTimeout,
} from "./middleware/hardening.middleware.js";
import routes from "./routes/index.js";
import scimRoutes from "./modules/scim/scim.routes.js";
import collectorRoutes from "./modules/network/collector.routes.js";
import newsletterRoutes from "./modules/newsletter/newsletter.routes.js";
import marketingPublicRoutes from "./modules/marketing/email/public.routes.js";
import portalRoutes from "./modules/helpdesk/portal.routes.js";
import { STORAGE_ROOT } from "./lib/storage.js";
import { cacheStatus } from "./lib/cache.js";
import { privateByDefault, siteHeaders, trustProxy, uploadHeaders } from "./lib/httpCaching.js";
import publicPages from "./lib/publicPages.js";
import { billingWebhook } from "./modules/account/account.controller.js";
import { paddleWebhookIpAllowlist } from "./modules/billing/paddle-webhook-ips.js";
import prisma from "./config/database.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();

// Correct client IPs behind a proxy/ingress so rate limiting keys on the real
// address (Retry-After, per-IP budgets, audit logs), with or without a CDN.
app.set("trust proxy", trustProxy);
app.disable("x-powered-by");

// ── Speed ────────────────────────────────────────────────────────────────────
app.use(compression());

// ── Security headers ─────────────────────────────────────────────────────────
// CORS: when CORS_ORIGINS is set (comma-separated), only those origins may call
// the API cross-origin. Unset ⇒ reflect (fine for the same-origin SPA / dev).
// Auth rides in the Authorization header (no cookies), so credentials stay off.
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
app.use(cors({
  origin: ALLOWED_ORIGINS.length
    ? (origin, cb) => cb(null, !origin || ALLOWED_ORIGINS.includes(origin))
    : true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  maxAge: 86400,
}));
app.use(helmet({
  contentSecurityPolicy: false,          // SPA is served same-origin
  crossOriginResourcePolicy: false,      // uploaded assets are cross-origin-read
  hsts: { maxAge: 15552000, includeSubDomains: true },
}));

app.use(requestLogger);

// ── Overload protection (shed load before the event loop drowns) ─────────────
app.use(concurrencyLimiter({ max: Number(process.env.MAX_INFLIGHT) || 250 }));
app.use(requestTimeout({ ms: Number(process.env.REQUEST_TIMEOUT_MS) || 25_000 }));

// Global per-IP rate limit — a coarse backstop; auth/write routes add stricter
// limits of their own. Health checks are never limited.
app.use(rateLimit({
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_PER_MIN) || 600,
  standardHeaders: true,
  legacyHeaders: false,
  // Never limit health probes — under both the bare and /api-prefixed paths that
  // orchestrators hit — or a traffic spike would 429 the probes and get the pod
  // wrongly restarted/evicted. SCIM is exempt too: a directory sync legitimately
  // bursts far above a human rate, and it carries its own limiter + bearer token.
  skip: (req) => /^\/(api\/)?health(\/(live|ready))?$/.test(req.path) || req.path.startsWith("/scim/"),
  message: { message: "Too many requests — slow down and try again shortly.", status: 429 },
}));

// Payment-provider signatures are checked against the original request bytes.
app.post(
  "/api/account/billing/webhook",
  paddleWebhookIpAllowlist,
  express.raw({ type: "application/json" }),
  billingWebhook,
);

// ── SCIM 2.0 provisioning (IdP → ExecUI) ─────────────────────────────────────
// Mounted before the JSON guard below because SCIM clients send
// `application/scim+json`; this router parses and validates its own bodies and
// authenticates with a bearer token rather than a session.
app.use("/scim/v2", scimRoutes);

// ── Network collectors (on-site agents) ──────────────────────────────────────
// Mounted before the shared body parser: a report from a large network is
// bigger than the app's 200 KB limit. Authenticated by collector token only.
app.use("/api/collector", collectorRoutes);

// ── Public marketing endpoints ───────────────────────────────────────────────
// Email provider webhooks (verified against the raw body, so before the JSON
// parser) and the unsubscribe page/one-click POST (form-encoded, no session).
app.use("/api/public/marketing", marketingPublicRoutes);
// "Stay in the loop" on the website: SUL TECH's own updates, not a tenant's list.
app.use("/api/public/newsletter", newsletterRoutes);

// ── Body parsing + universal input hygiene ───────────────────────────────────
// The SAML HTTP-POST binding delivers the assertion as
// application/x-www-form-urlencoded (fixed by the SAML 2.0 spec), so the ACS
// endpoint is exempt from the JSON-only guard. Its body is still size-capped and
// the assertion itself must carry a valid signature.
const SAML_ACS_PATH = /^\/api\/auth\/sso\/saml\/[^/]+\/callback$/;
app.use((req, res, next) =>
  SAML_ACS_PATH.test(req.path) ? next() : enforceJsonContentType(req, res, next));
app.use(express.json({ limit: "200kb" }));
app.use(express.urlencoded({ extended: false, limit: "200kb" }));
app.use(sanitizeInput);   // reject prototype-pollution / oversized payloads

// ── Health checks ────────────────────────────────────────────────────────────
// Liveness: is the process up? (No DB — a DB blip must not restart the pod.)
const live = (_req, res) => res.json({ status: "ok", uptimeSec: Math.round(process.uptime()) });
app.get("/health/live", live);
app.get("/api/health/live", live);

// Readiness / full health: can we actually serve? (DB reachable within 2s.)
const ready = async (_req, res) => {
  const started = Date.now();
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, rej) => setTimeout(() => rej(new Error("db timeout")), 2000)),
    ]);
    res.json({ status: "ok", db: "up", dbMs: Date.now() - started, cache: cacheStatus(), uptimeSec: Math.round(process.uptime()) });
  } catch (err) {
    res.status(503).json({ status: "degraded", db: "down", error: err.message, uptimeSec: Math.round(process.uptime()) });
  }
};
app.get("/health", ready);
app.get("/health/ready", ready);
app.get("/api/health", ready);

// ── Object storage (uploaded assets served from disk, not the DB) ─────────
app.use("/api/uploads", express.static(STORAGE_ROOT, { setHeaders: uploadHeaders }));

// Everything below is one person's data unless the route says otherwise.
app.use("/api", privateByDefault);

// ── Customer support portal ───────────────────────────────────────────────
// Mounted ahead of the app's routes: its callers are customers with no
// account, identified by the organization slug in the path plus (for their own
// tickets) a portal session token. It carries its own rate limits.
app.use("/api/portal", portalRoutes);

// ── API routes ────────────────────────────────────────────────────────────
app.use("/api", routes);

// ── Unmatched /api/* always return JSON (never HTML) ─────────────────────
app.use("/api", (_req, res) => {
  res.status(404).json({ message: "Not found" });
});

// ── Search engines: robots.txt and sitemap.xml ───────────────────────────
// Before the SPA fallback, which would answer both with index.html.
app.use(publicPages);

// ── Serve frontend build (production) ────────────────────────────────────
const distPath = path.resolve(__dirname, "../../frontend/dist");
if (fs.existsSync(distPath)) {
  // `extensions`: /privacy is served from privacy.html, which carries that
  // page's own title and description (see frontend/vite.config.js).
  app.use(express.static(distPath, { extensions: ["html"], setHeaders: siteHeaders }));
  // A file from an earlier release. Answering with the page instead would let a
  // browser or CDN keep HTML under a script's address.
  app.use("/assets", (_req, res) => res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found\n"));
  // SPA fallback: all non-API routes return index.html
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distPath, "index.html"), { headers: { "Cache-Control": "no-cache" } });
  });
}

// errorHandler reports 5xx errors itself. The PostHog SDK's own Express handler
// isn't used: it also reports 4xx and sends full request URLs.
startAnalytics();
app.use(errorHandler);

export default app;
