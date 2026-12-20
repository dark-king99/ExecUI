/**
 * What a customer's website talks to, under /api/public/marketing:
 *   GET  /web/:key.js    the snippet, with the campaigns running now
 *   POST /web/:key/hit   one view or click: { id, v: "A" | "B", what: "view" | "click" }
 */
import express from "express";
import { runUnscoped, runWithTenant } from "../../../lib/tenantContext.js";
import { log } from "../../../lib/logger.js";
import { limited } from "../streams/limits.js";
import { findSnippet, recordHit, script } from "./web.service.js";

const router = express.Router();
const site = (key) => (/^web_[\w-]{20}$/.test(key) ? runUnscoped(() => findSnippet(key)) : null);
const hostOf = (referer) => { try { return new URL(referer).host; } catch { return null; } };

router.get("/web/:key.js", async (req, res) => {
  res.set({ "Cache-Control": "public, max-age=300", "Cross-Origin-Resource-Policy": "cross-origin", "X-Content-Type-Options": "nosniff" }).type("application/javascript");
  try {
    const s = await site(req.params.key);
    if (!s) return res.status(404).send("/* unknown site */\n");
    return res.send(await runWithTenant({ tenantId: s.tenantId }, () => script(s, hostOf(req.get("referer")))));
  } catch (e) {
    log.warn?.("marketing_web_snippet_failed", { error: e.message });
    return res.set("Cache-Control", "no-store").send("/* unavailable */\n"); // never an error in someone's page
  }
});

router.post("/web/:key/hit", express.text({ type: "*/*", limit: "1kb" }), async (req, res) => {
  res.status(204);
  try {
    const hit = JSON.parse(typeof req.body === "string" ? req.body : "null");
    if (!hit || limited(`web:${req.ip}:${hit.id}`, 20)) return res.end();
    const s = await site(req.params.key);
    if (s) await runWithTenant({ tenantId: s.tenantId }, () => recordHit(s, hit));
  } catch { /* a lost count is not worth an error on someone's page */ }
  return res.end();
});

export default router;
