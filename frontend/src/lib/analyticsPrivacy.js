/**
 * What analytics may see of a URL. Pure functions, no SDK, so they can be tested
 * on their own (backend/test/analytics.test.mjs).
 *
 * Addresses in this app can carry secrets (signing tokens, sign-in codes, magic
 * links) or customer data (search text), so only the path and a short list of
 * campaign parameters ever leave the browser.
 */

// Pages for a tenant's own customers and counterparties, and pages whose
// address holds a one-time credential. Analytics doesn't run on these at all.
const PRIVATE_PAGES = /^\/(sign|portal)\/|^\/sso\/callback|^\/auth\/handoff/;

export const isPrivatePage = (pathname) => PRIVATE_PAGES.test(String(pathname ?? ""));

const KEEP_PARAM = /^(utm_[a-z]+|gclid|fbclid|checkout|trial|onboarding)$/;

// A path part holding a long id or a number names one customer's record.
const RECORD_ID = /\/(?:[0-9a-f]{8}-[0-9a-f-]{27}|\d+|(?=[^/]*\d)[\w-]{20,})(?=\/|$)/gi;

export const scrubPath = (path) => {
  const [, origin, rest] = /^(https?:\/\/[^/?#]*)?([^?#]*)/.exec(String(path));
  return (origin ?? "") + rest.replace(/\/(sign|portal)\/[^/]+/g, "/$1/:redacted").replace(RECORD_ID, "/:id");
};

/** Keep origin + path + campaign parameters; drop everything else. */
export function scrubUrl(value) {
  if (typeof value !== "string" || !/^(https?:\/\/|\/)/.test(value)) return value;
  const query = value.split("#")[0].split("?")[1] ?? "";
  const kept = new URLSearchParams([...new URLSearchParams(query)].filter(([k]) => KEEP_PARAM.test(k))).toString();
  return scrubPath(value) + (kept ? `?${kept}` : "");
}

const URL_KEY = /url|referrer|pathname|href|^path$/i;

function scrubProps(props) {
  if (!props || typeof props !== "object") return props;
  const out = { ...props };
  for (const [key, value] of Object.entries(out)) {
    if (key === "$set" || key === "$set_once") out[key] = scrubProps(value);
    else if (URL_KEY.test(key)) out[key] = scrubUrl(value);
  }
  // Error messages can quote what someone typed.
  if (Array.isArray(out.$exception_list)) {
    out.$exception_list = out.$exception_list.map((e) => ({ ...e, value: String(e?.value ?? "").replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, "[email]") }));
  }
  // Clicked elements: links keep their path only, and labels that usually hold
  // record names ("Open Acme Ltd") are dropped.
  if (typeof out.$elements_chain === "string") {
    out.$elements_chain = out.$elements_chain
      .replace(/(href=")([^"]*)(")/g, (_, a, url, b) => a + scrubUrl(url) + b)
      .replace(/(attr__(?:aria-label|title|alt|placeholder|value)=")[^"]*(")/g, "$1$2");
  }
  return out;
}

/** posthog-js `before_send`: the last stop before an event leaves the browser. */
export function scrubEvent(event) {
  if (!event) return event;
  return {
    ...event,
    properties: scrubProps(event.properties),
    ...(event.$set ? { $set: scrubProps(event.$set) } : {}),
    ...(event.$set_once ? { $set_once: scrubProps(event.$set_once) } : {}),
  };
}
