/**
 * Telling people about a new network alert: the connected chat channel, and the
 * alert email from Network settings. Alerts raised within half a minute of each
 * other go out as one email, so an outage doesn't send fifty.
 */
import { runWithTenant } from "../../lib/tenantContext.js";
import { sendEmail } from "../../lib/email.js";
import { log } from "../../lib/logger.js";
import { notifyChat } from "../connections/chat.service.js";
import { brandingFor, senderFor } from "../settings/settings.service.js";
import { loadSettings } from "./network.settings.js";

const WAIT_MS = 30_000;
const MAX_LISTED = 50;
const waiting = new Map(); // tenantId → { alerts, timer }

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const appUrl = () => (process.env.FRONTEND_URL || process.env.APP_URL || "http://localhost:5173").replace(/\/$/, "");

/** Send what is waiting for one organization. `send` is replaceable for tests. */
export async function flushAlertEmail(tenantId, send = sendEmail) {
  const batch = waiting.get(tenantId);
  if (!batch) return { sent: false };
  clearTimeout(batch.timer);
  waiting.delete(tenantId);
  return runWithTenant({ tenantId }, async () => {
    const { alertEmail } = await loadSettings(tenantId);
    if (!alertEmail) return { sent: false };
    const brand = await brandingFor(tenantId);
    const { alerts } = batch;
    const listed = alerts.slice(0, MAX_LISTED);
    const more = alerts.length - listed.length;
    const url = `${appUrl()}${alerts.length === 1 ? alerts[0].link : "/network/alerts"}`;
    const subject = (alerts.length === 1 ? alerts[0].title : `${alerts.length} new network alerts`).replace(/[\r\n]+/g, " ");
    return send({
      tenantId, to: alertEmail, from: senderFor(brand), context: "network_alert", subject: `${subject} — ${brand.productName}`,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">${listed.map((a) => `<p><strong>${esc(a.title)}</strong><br>${esc(a.text)}</p>`).join("")}${more > 0 ? `<p>And ${more} more.</p>` : ""}<p><a href="${url}">Open in ${esc(brand.productName)}</a></p><p style="font-size:13px;color:#555">You get this because your address is the alert email in Network settings.</p></div>`,
      text: `${listed.map((a) => `${a.title}\n${a.text}`).join("\n\n")}${more > 0 ? `\n\nAnd ${more} more.` : ""}\n\n${url}`,
    });
  });
}

/** Send everything still waiting. For shutting down. */
export const flushAllAlertEmails = () => Promise.allSettled([...waiting.keys()].map((tenantId) => flushAlertEmail(tenantId)));

export function announceAlert(tenantId, { severity, title, text = "", link = "/network/alerts" }) {
  const mark = { critical: "🔴 ", warning: "🟠 " }[severity] ?? "";
  notifyChat(tenantId, "network_alerts", { title: `${mark}${title}`, text, link });
  let batch = waiting.get(tenantId);
  if (!batch) {
    const timer = setTimeout(() => {
      flushAlertEmail(tenantId).catch((e) => log.warn?.("alert_email_failed", { tenantId, error: e.message }));
    }, WAIT_MS);
    timer.unref?.();
    waiting.set(tenantId, (batch = { alerts: [], timer }));
  }
  batch.alerts.push({ title, text, link });
}
