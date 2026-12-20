/**
 * Public, mounted at /api/public/newsletter:
 *   POST /                      { email } → sends a confirmation email
 *   GET  /confirm/:token        page with a button (mail scanners open links, so
 *   POST /confirm/:token        opening one must not confirm anything)
 *   GET  /unsubscribe/:token
 *   POST /unsubscribe/:token
 */
import express from "express";
import { rateLimit } from "../../middleware/ratelimit.middleware.js";
import { sendError } from "../../lib/errors.js";
import { subscribe, confirm, unsubscribe, readToken, linkToken } from "./newsletter.service.js";

const router = express.Router();

router.post("/", rateLimit({ windowMs: 60_000, max: 5 }), express.json({ limit: "2kb" }), async (req, res) => {
  try {
    await subscribe(req.body?.email);
    res.status(202).json({ message: "Check your inbox and click the link to confirm." });
  } catch (e) {
    sendError(res, e);
  }
});

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;color:#111}button{font:inherit;padding:10px 18px;border-radius:8px;border:0;background:#111;color:#fff;cursor:pointer}</style></head><body>
<h1>${title}</h1>${body}</body></html>`;

const button = (label) => `<form method="post"><button type="submit">${label}</button></form>`;
const invalid = (res) => res.status(400).type("html").send(page("Link not valid", "<p>This link is incomplete or has expired. You can sign up again on our website.</p>"));

const ACTIONS = {
  confirm: {
    run: confirm,
    ask: page("Confirm your subscription", `<p>Get product updates from ExecUI by SUL TECH.</p>${button("Confirm")}`),
    done: (row) => page("You're subscribed", `<p>We'll email you when there's something new. You can <a href="../unsubscribe/${linkToken("unsubscribe", row.id)}">unsubscribe</a> at any time.</p>`),
  },
  unsubscribe: {
    run: unsubscribe,
    ask: page("Unsubscribe?", `<p>Stop product updates from ExecUI.</p>${button("Unsubscribe")}`),
    done: () => page("You're unsubscribed", "<p>You won't get product updates from us any more.</p>"),
  },
};

for (const [action, { run, ask, done }] of Object.entries(ACTIONS)) {
  router.get(`/${action}/:token`, (req, res) => {
    if (!readToken(action, req.params.token)) return invalid(res);
    res.type("html").send(ask);
  });
  router.post(`/${action}/:token`, rateLimit({ windowMs: 60_000, max: 10 }), async (req, res) => {
    const row = await run(req.params.token).catch(() => null);
    if (!row) return invalid(res);
    res.type("html").send(done(row));
  });
}

export default router;
