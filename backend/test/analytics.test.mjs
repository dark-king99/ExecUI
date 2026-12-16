/** What product analytics may send, and which failures it must report. */
import test from "node:test";
import assert from "node:assert/strict";
import { PostHog } from "posthog-node";

// Analytics is off under the test runner; turn it on here against a fake client.
process.env.POSTHOG_KEY = "phc_test";
process.env.POSTHOG_HOST = "https://posthog.invalid";
process.env.NODE_ENV = "production";
const context = process.env.NODE_TEST_CONTEXT;
delete process.env.NODE_TEST_CONTEXT;
const analytics = await import("../src/lib/analytics.js");
const { sendError, NotFoundError } = await import("../src/lib/errors.js");
const { errorHandler } = await import("../src/middleware/error.middleware.js");
if (context) process.env.NODE_TEST_CONTEXT = context;
const { scrubUrl, scrubEvent, isPrivatePage } = await import("../../frontend/src/lib/analyticsPrivacy.js");

const reports = [];
PostHog.prototype.captureException = function (error, id, props) { reports.push({ error, id, props }); };

const req = (over = {}) => ({
  method: "GET", baseUrl: "/api/crm", route: { path: "/deals/:id" }, originalUrl: "/api/crm/deals/42?email=a@b.co",
  id: "r1", user: { userId: "u1", tenantId: "t1" }, ...over,
});
const res = (request) => { const r = { req: request, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };

test("addresses lose tokens, codes and search text but keep campaign parameters", () => {
  assert.equal(scrubUrl("https://app.test/sso/callback?code=SECRET&next=/x"), "https://app.test/sso/callback");
  assert.equal(scrubUrl("https://app.test/sign/SECRET"), "https://app.test/sign/:redacted");
  assert.equal(scrubUrl("/search?q=Jane+Doe#top"), "/search");
  assert.equal(scrubUrl("https://site.test/?utm_source=x&t=SECRET"), "https://site.test/?utm_source=x");
  assert.equal(scrubUrl("$direct"), "$direct");
});

test("every copy of the address on a browser event is cleaned, and element labels dropped", () => {
  const e = scrubEvent({
    event: "$autocapture",
    properties: {
      $current_url: "https://a.test/x?t=SECRET", $referrer: "https://a.test/sign/SECRET",
      $set_once: { $initial_current_url: "https://a.test/?code=SECRET" },
      $elements_chain: 'a:attr__aria-label="Open SECRET"attr__href="/crm?q=SECRET"href="/crm?q=SECRET"', plan: "pro",
    },
    $set_once: { $initial_referrer: "https://a.test/?t=SECRET" },
  });
  assert.doesNotMatch(JSON.stringify(e), /SECRET/);
  assert.equal(e.properties.plan, "pro");
  assert.equal(scrubEvent(null), null);
});

test("analytics stays off on customer portal, signing and credential pages", () => {
  for (const p of ["/sign/abc", "/portal/acme", "/sso/callback", "/auth/handoff"]) assert.ok(isPrivatePage(p), p);
  for (const p of ["/", "/crm", "/signup", "/overview", "/signature"]) assert.ok(!isPrivatePage(p), p);
});

test("a 5xx answered by a route's own catch block is reported, without ids or query", () => {
  reports.length = 0;
  const r = res(req());
  sendError(r, new Error("boom"));
  assert.equal(r.code, 500);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, "u1");
  assert.equal(reports[0].props.route, "GET /api/crm/deals/:id");
  assert.deepEqual(reports[0].props.$groups, { company: "t1" });
  sendError(res(req()), new NotFoundError());
  assert.equal(reports.length, 1, "4xx is the caller's mistake, not an issue to fix");
});

test("the error middleware reports 5xx only, and reduces unmatched urls", () => {
  reports.length = 0;
  errorHandler(new Error("x"), req({ route: undefined, originalUrl: "/api/sign/9f8e7d6c?t=SECRET", user: undefined }), res(), () => {});
  errorHandler(new NotFoundError(), req(), res(), () => {});
  assert.equal(reports.length, 1);
  assert.equal(reports[0].props.route, "GET /api/sign/:id");
  assert.equal(reports[0].id, "server");
});

test("a failing background job is reported once per window, not every tick", () => {
  reports.length = 0;
  const failed = analytics.jobFailed("demo_job");
  assert.equal(failed(new Error("db down")), true);
  assert.equal(failed(new Error("db down")), false);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].props.job, "demo_job");
});

test("personal data is taken out of error messages and events say where they came from", () => {
  const e = analytics.beforeSend({ event: "$exception", properties: { $exception_list: [{ type: "Error", value: "dup jane@acme.com" }] } });
  assert.doesNotMatch(JSON.stringify(e), /jane@acme/);
  assert.equal(e.properties.app, "exec-ui-api");
  assert.equal(e.properties.environment, "production");
});

test("every file that reports background job failures imports the reporter", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const root = new URL("../src/", import.meta.url);
  const users = readdirSync(root, { recursive: true })
    .filter((f) => f.endsWith(".js") && !f.endsWith("lib/analytics.js"))
    .map((f) => [f, readFileSync(new URL(f, root), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")])
    .filter(([, src]) => /\bjobFailed\(/.test(src));
  assert.ok(users.length > 0);
  assert.deepEqual(users.filter(([, src]) => !/^import \{[^}]*\bjobFailed\b/m.test(src)).map(([f]) => f), []);
});
