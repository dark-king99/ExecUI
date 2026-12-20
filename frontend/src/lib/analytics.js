/**
 * Product analytics — a thin, provider-agnostic layer over PostHog.
 *
 * Two separate trackers:
 *
 *   Everyone   General numbers for SUL TECH: pages opened, clicks, speed and
 *              errors. Nothing is stored on the device (no cookie, no browser
 *              storage), nobody is identified, and no event names a person, a
 *              role or an organization. PostHog counts visitors with a code it
 *              works out itself and changes every day ("cookieless" mode, which
 *              must also be on in the PostHog project settings or every event is
 *              dropped). Sessions are never recorded.
 *
 *   SUL TECH   Accounts the server marks as `staff` (backend/src/lib/staff.js)
 *   staff      are identified, their sessions recorded with text and images
 *              masked, and they are left out of the general numbers.
 *
 * Without VITE_POSTHOG_KEY every call is a no-op. Also off: when the browser
 * sends Do Not Track, and on customer portal, signing and credential pages.
 * Analytics can never throw into the app.
 *
 * Swapping providers later means changing only this file — nothing else imports
 * the SDK.
 */
import { isPrivatePage, scrubEvent, scrubUrl } from "./analyticsPrivacy";

const KEY = import.meta.env.VITE_POSTHOG_KEY;
const HOST = import.meta.env.VITE_POSTHOG_HOST;
const API_HOST = (() => {
  if (typeof window === "undefined") return undefined;
  try {
    return new URL(import.meta.env.VITE_API_BASE_URL || "/api", window.location.origin).hostname;
  } catch {
    return window.location.hostname;
  }
})();

if (import.meta.env.DEV && (!KEY || !HOST)) {
  console.warn("Product analytics is off: set VITE_POSTHOG_KEY and VITE_POSTHOG_HOST in frontend/.env to turn it on.");
}

const ORIGIN = { environment: import.meta.env.MODE, app: "exec-ui-web" }; // on every event
const STAFF_STORE = "execui_staff";

let sdk = null; // the posthog library once loaded
let general = null; // tracker for everyone
let staff = null; // tracker for SUL TECH staff, while one is signed in
let staffUser = null; // the signed-in staff account, if any
let starting = false;
const queue = []; // calls made before the SDK finished loading

function optedOut() {
  try {
    if (localStorage.getItem("analytics_opt_out") === "1") return true;
    const dnt = navigator.doNotTrack || window.doNotTrack || navigator.msDoNotTrack;
    return dnt === "1" || dnt === "yes";
  } catch {
    return false;
  }
}

/** True when a provider is configured, the user hasn't opted out, and this isn't a customer-facing or credential page. */
export function analyticsEnabled() {
  return !!KEY && !!HOST && !optedOut() &&
    !(typeof window !== "undefined" && isPrivatePage(window.location.pathname));
}

// Autocapture keeps running after a move to a page analytics is off for.
const onAllowedPage = (event) => (analyticsEnabled() ? scrubEvent(event) : null);

const COMMON = {
  api_host: HOST,
  // Where the PostHog app itself lives (US cloud). Needed when api_host is a
  // reverse proxy, so the toolbar and links to PostHog still work.
  ui_host: "https://us.posthog.com",
  capture_pageview: false, // SPA pageviews are sent manually (see trackPageview)
  capture_pageleave: true, // not automatic once pageviews are manual; gives time on page
  autocapture: true, // clicks / inputs → "what did they interact with"
  mask_all_text: true, // which element was clicked, never the record name on it
  capture_performance: true, // page + resource timings → slow-UI signals
  logs: { serviceName: "exec-ui-web", environment: import.meta.env.MODE },
  respect_dnt: true,
  // Use the SDK's global handlers for uncaught browser errors and rejections.
  capture_exceptions: {
    capture_unhandled_errors: true,
    capture_unhandled_rejections: true,
    capture_console_errors: false,
  },
};

const GENERAL = {
  ...COMMON,
  cookieless_mode: "always",
  disable_session_recording: true,
  before_send: (event) => (staffUser ? null : onAllowedPage(event)),
};

const STAFF = {
  ...COMMON,
  persistence: "localStorage",
  persistence_name: STAFF_STORE,
  before_send: onAllowedPage,
  // Sends the session id with API requests, so a server error opens next to the
  // recording it happened in.
  tracing_headers: API_HOST ? [API_HOST] : [],
  session_recording: {
    maskAllInputs: true, // never record what is typed
    maskTextSelector: "*", // screens hold customers' CRM, HR and finance data
    blockSelector: "img, video, canvas, iframe, [data-private]",
    maskCapturedNetworkRequestFn: (request) => {
      request.name = scrubUrl(request.name);
      request.requestHeaders = undefined;
      request.responseHeaders = undefined;
      request.requestBody = undefined;
      request.responseBody = undefined;
      return request;
    },
  },
};

/** Remove the cookies and storage earlier versions left on people's devices. */
function forgetOldIds() {
  try {
    const old = (name) => /^(__)?ph_/.test(name) && !name.includes(STAFF_STORE);
    for (const store of [localStorage, sessionStorage]) {
      for (const key of Object.keys(store)) if (old(key)) store.removeItem(key);
    }
    localStorage.removeItem("analytics_identified");
    const host = window.location.hostname;
    for (const name of document.cookie.split(";").map((c) => c.split("=")[0].trim()).filter(old)) {
      for (const domain of ["", `; domain=${host}`, `; domain=.${host.split(".").slice(-2).join(".")}`]) {
        document.cookie = `${name}=; path=/; max-age=0${domain}`;
      }
    }
  } catch { /* storage blocked: nothing was left there either */ }
}

/** Load + initialise the provider once. Safe no-op without a key / on opt-out. */
export async function initAnalytics() {
  if (general || starting || !analyticsEnabled()) return;
  starting = true;
  try {
    ({ default: sdk } = await import("posthog-js"));
    forgetOldIds();
    sdk.init(KEY, GENERAL);
    sdk.register(ORIGIN);
    general = sdk;
    if (staffUser) startStaff();
    logInfo("browser_analytics_initialized", { runtime: "web" });
    for (const [method, args] of queue.splice(0)) send(method, args);
  } catch {
    // Provider failed to load — stay a no-op, never break the app.
  } finally {
    starting = false;
  }
}

function startStaff() {
  try {
    if (staff) staff.startSessionRecording(); // a second staff sign-in on this page
    else {
      staff = sdk.init(KEY, STAFF, "staff");
      staff.register(ORIGIN);
    }
    // The internal flag keeps staff out of the dashboards.
    staff.identify(String(staffUser.id), { $internal_or_test_user: true });
  } catch { /* ignore */ }
}

const tracker = () => (staffUser && staff) || general;

function send(method, args) {
  try { tracker()[method]?.(...args); } catch { /* ignore */ }
}

function call(method, ...args) {
  if (!analyticsEnabled()) return;
  if (general) send(method, args);
  else queue.push([method, args]);
}

/** Send an explicit operational log without forwarding browser console output. */
export function logInfo(body, attributes = {}) {
  if (!analyticsEnabled() || !general) return;
  try {
    tracker().logger?.info(body, attributes);
  } catch {
    /* logging must never affect the UI */
  }
}

/** Someone signed in. Only SUL TECH staff are identified; for anyone else this does nothing. */
export function identify(user) {
  if (!user?.staff || !user.id) { resetAnalytics(); return; }
  if (staffUser?.id === user.id) return;
  staffUser = { id: user.id };
  if (general && analyticsEnabled()) startStaff();
}

/** Signed out: stop recording and forget the staff account. */
export function resetAnalytics() {
  if (!staffUser) return;
  staffUser = null;
  try {
    staff?.stopSessionRecording();
    staff?.reset();
    staff?.register(ORIGIN); // reset clears these
  } catch { /* ignore */ }
}

/** Fire a named product event (funnel step, feature use, …). Never pass a name, an id or anything typed. */
export function track(event, props = {}) {
  call("capture", event, props);
}

/** Record an SPA pageview (drop-off funnels are built from these). */
export function trackPageview(path) {
  initAnalytics(); // in case the first page was one analytics stays off for
  call("capture", "$pageview", { path, // Without the fragment, which can carry a one-time token.
    $current_url: typeof window !== "undefined" ? window.location.href.split("#")[0] : path });
}

/** Report a client-side error with context (component, route, …). */
export function captureError(error, context = {}) {
  if (!error) return;
  call("captureException", error instanceof Error ? error : new Error(String(error)), context);
}
