import prisma from "../../config/database.js";
import { publish, publishMany } from "../../lib/sse.js";
import { sendEmail, emailConfigured } from "../../lib/email.js";
import { log } from "../../lib/logger.js";
import { brandingFor, senderFor } from "../settings/settings.service.js";
import { routeFor } from "./notifications.prefs.js";

const shape = (n) => ({
  id: n.id, type: n.type, title: n.title, body: n.body, link: n.link,
  actorName: n.actorName, read: !!n.readAt, time: n.createdAt,
});

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Email a notification to the people who asked for it. Never holds up the work that caused it. */
async function emailTo(userIds, { tenantId, title, body, link }) {
  if (!userIds.length || !emailConfigured()) return;
  const [users, brand] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds }, tenantId, isActive: true, status: "active" }, select: { email: true, firstName: true } }),
    brandingFor(tenantId),
  ]);
  const base = (process.env.FRONTEND_URL || process.env.APP_URL || "http://localhost:5173").replace(/\/$/, "");
  const url = link?.startsWith("/") ? `${base}${link}` : base;
  const manage = `${base}/account/notifications`;
  await Promise.allSettled(users.map((u) => sendEmail({
    tenantId, to: u.email, from: senderFor(brand), context: "notification",
    subject: String(title).replace(/[\r\n]+/g, " ").slice(0, 150),
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111"><p>Hi ${esc(u.firstName)},</p><p><b>${esc(title)}</b></p>${body ? `<p>${esc(body)}</p>` : ""}<p><a href="${esc(url)}">Open in ${esc(brand.productName)}</a></p><p style="font-size:12px;color:#666">You chose to get these by email. <a href="${esc(manage)}">Change notification settings</a></p></div>`,
    text: `Hi ${u.firstName},\n\n${title}\n${body ?? ""}\n\n${url}\n\nChange notification settings: ${manage}`,
  })));
}
const alsoEmail = (ids, payload) => emailTo(ids, payload).catch((e) => log.warn?.("notification_email_failed", { error: e.message }));

/** Create a notification for a single recipient (internal helper). */
export async function notify({ tenantId, userId, type = "message", title, body, link, actorName }) {
  if (!userId) return null;
  const to = await routeFor(tenantId, [userId], type);
  alsoEmail(to.email, { tenantId, title, body, link });
  if (!to.inApp.length) return null;
  const row = await prisma.notification.create({
    data: { tenantId, userId, type, title, body: body || null, link: link || null, actorName: actorName || null },
  });
  publish(userId, "notification", shape(row)); // real-time bell update
  return row;
}

/** Fan a notification out to many recipients. */
export async function notifyMany(userIds, payload) {
  const all = [...new Set((userIds || []).filter(Boolean))];
  if (!all.length) return;
  const to = await routeFor(payload.tenantId, all, payload.type || "message");
  alsoEmail(to.email, payload);
  const ids = to.inApp;
  if (!ids.length) return;
  await prisma.notification.createMany({
    data: ids.map((userId) => ({
      tenantId: payload.tenantId, userId, type: payload.type || "message",
      title: payload.title, body: payload.body || null, link: payload.link || null, actorName: payload.actorName || null,
    })),
  });
  publishMany(ids, "notification", { type: payload.type || "message", title: payload.title, body: payload.body ?? null, link: payload.link ?? null });
}

export async function list(tenantId, userId, { limit = 30, unreadOnly = false } = {}) {
  const where = { tenantId, userId, ...(unreadOnly ? { readAt: null } : {}) };
  const rows = await prisma.notification.findMany({ where, orderBy: { createdAt: "desc" }, take: Number(limit) });
  return rows.map(shape);
}

export async function unreadCount(tenantId, userId) {
  return prisma.notification.count({ where: { tenantId, userId, readAt: null } });
}

export async function markRead(tenantId, userId, id) {
  await prisma.notification.updateMany({ where: { id, tenantId, userId, readAt: null }, data: { readAt: new Date() } });
  return { ok: true };
}

export async function markAllRead(tenantId, userId) {
  await prisma.notification.updateMany({ where: { tenantId, userId, readAt: null }, data: { readAt: new Date() } });
  return { ok: true };
}
