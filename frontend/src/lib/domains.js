/**
 * Two-domain deployment.
 *
 *   VITE_SITE_ORIGIN=https://executiveui.com       Home, enterprise sign-up, Paddle checkout
 *   VITE_APP_ORIGIN=https://app.executiveui.com    sign-in and the workspace
 *
 * Paddle checkout always opens on the website, so only that one domain needs
 * Paddle approval. The workspace's Billing page sends people there to pay and
 * Paddle brings them back.
 *
 * The same build serves both hostnames and decides what to show from the one
 * it's on. When the two aren't set (local development, single-domain hosting)
 * everything runs on one origin, exactly as before.
 *
 * Browsers keep sessions per domain, so moving a signed-in person from the site
 * to the app goes through a one-time hand-off code (see /auth/handoff).
 */
const clean = (v) => (v ? String(v).trim().replace(/\/+$/, "") : "");
const SITE = clean(import.meta.env.VITE_SITE_ORIGIN);
const APP = clean(import.meta.env.VITE_APP_ORIGIN);

export const splitDomains = !!(SITE && APP && SITE !== APP);

const hostOf = (origin) => { try { return new URL(origin).host; } catch { return ""; } };
const siteHosts = splitDomains ? [hostOf(SITE), `www.${hostOf(SITE)}`] : [];

/** "site" (executiveui.com), "app" (app.executiveui.com) or "single". */
export function domainArea() {
  if (!splitDomains || typeof window === "undefined") return "single";
  const host = window.location.host;
  if (siteHosts.includes(host)) return "site";
  return "app";
}

/** Paths the marketing site serves itself; everything else belongs to the app. */
export const SITE_PATHS = ["/", "/home", "/signup", "/onboarding", "/welcome", "/checkout", "/privacy", "/refunds", "/terms", "/acceptable-use", "/security"];
/** Website pages the workspace domain must send back to the website. */
export const CHECKOUT_PATHS = ["/signup", "/onboarding", "/welcome", "/checkout"];

/** Absolute URL on the workspace domain (or a plain path on a single domain). */
export const appUrl = (path = "/") => (splitDomains ? `${APP}${path}` : path);
/** Absolute URL on the marketing site (or a plain path on a single domain). */
export const siteUrl = (path = "/") => (splitDomains ? `${SITE}${path}` : path);

/** The address to link to for one of our own paths, from the domain we're on:
 *  the path itself when this domain serves it, otherwise the other domain's
 *  full address. The website's front page is "/", never its duplicate "/home". */
export function linkFor(path) {
  const area = domainArea();
  const pathname = path.split(/[?#]/)[0];
  if (area === "site") {
    if (pathname === "/home") return "/";
    return SITE_PATHS.includes(pathname) ? path : appUrl(path);
  }
  if (area === "app" && CHECKOUT_PATHS.includes(pathname)) return siteUrl(path);
  return path;
}

/** Only same-app relative paths may be used as a post-sign-in destination. */
export const safeNext = (next, fallback = "/home") =>
  typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : fallback;

/** The sign-in address for someone who opened `here` signed out; they return to
 *  that page afterwards. */
export function loginPathFor({ pathname, search = "", hash = "" }) {
  if (["/", "/home", "/login", "/signup"].includes(pathname)) return "/login";
  return `/login?next=${encodeURIComponent(`${pathname}${search}${hash}`)}`;
}

/** Where a signed-in person at /login belongs. */
export function afterLoginPath(search) {
  const next = safeNext(new URLSearchParams(search).get("next"));
  return /^\/(login|signup)([/?#]|$)/.test(next) ? "/home" : next;
}
