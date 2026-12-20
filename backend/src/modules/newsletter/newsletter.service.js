/**
 * "Stay in the loop" — SUL TECH's product updates.
 *
 * An address only joins the list after its owner clicks the link we email them,
 * so nobody can sign someone else up. Confirmed addresses are copied to Resend
 * Contacts, where updates are sent from. Our own table is the record: if Resend
 * refuses or is down, the address is kept and the daily job tries again.
 */
import crypto from "crypto";
import prisma from "../../config/database.js";
import { sendEmail, emailConfigured } from "../../lib/email.js";
import { log } from "../../lib/logger.js";
import { checkAddress } from "../auth/signup.service.js";
import { publicBase } from "../marketing/email/render.js";

const err = (message, status) => Object.assign(new Error(message), { status });
const RESEND_EVERY_MS = 10 * 60_000; // one confirmation email per address in this time
const PENDING_DAYS = 30;

// ── Links ────────────────────────────────────────────────────────────────────
const mac = (action, id) =>
  crypto.createHmac("sha256", process.env.JWT_SECRET).update(`newsletter:${action}:${id}`).digest("base64url");

export const linkToken = (action, id) => `${id}.${mac(action, id)}`;

/** The subscriber id a link was made for, or null if it was altered. */
export function readToken(action, token) {
  const [id, given] = String(token ?? "").split(".");
  if (!id || !given) return null;
  const a = Buffer.from(given), b = Buffer.from(mac(action, id));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
}

export const linkUrl = (action, id) => `${publicBase()}/api/public/newsletter/${action}/${linkToken(action, id)}`;

// ── Joining and leaving ──────────────────────────────────────────────────────
/** Save the address as pending and email it a confirmation link. */
export async function subscribe(input) {
  const email = await checkAddress(input);
  if (!emailConfigured()) throw err("Email sign-up isn't available right now. Please try again later.", 503);

  const row = await prisma.newsletterSubscriber.upsert({ where: { email }, create: { email }, update: {} });
  // Same answer whether or not the address is already on the list, so the form
  // can't be used to find out who subscribes.
  if (row.status === "confirmed") return;
  if (row.lastSentAt && Date.now() - row.lastSentAt.getTime() < RESEND_EVERY_MS) return;

  const confirm = linkUrl("confirm", row.id);
  const sent = await sendEmail({
    to: email,
    subject: "Confirm your subscription to ExecUI updates",
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">
<p>Please confirm that you want product updates from ExecUI by SUL TECH.</p>
<p><a href="${confirm}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Confirm subscription</a></p>
<p>If you didn't ask for this, ignore this email and you won't hear from us again.</p></div>`,
    text: `Please confirm that you want product updates from ExecUI by SUL TECH:\n${confirm}\n\nIf you didn't ask for this, ignore this email and you won't hear from us again.`,
    context: "newsletter:confirm",
  });
  if (!sent.sent) {
    log.warn("newsletter_confirmation_failed", { error: sent.error });
    throw err("We couldn't send the confirmation email. Check the address and try again.", 502);
  }
  await prisma.newsletterSubscriber.update({ where: { id: row.id }, data: { lastSentAt: new Date() } });
}

async function change(action, token, data) {
  const id = readToken(action, token);
  const row = id && await prisma.newsletterSubscriber.findUnique({ where: { id } });
  if (!row) return null;
  if (row.status === data.status) return row;
  const updated = await prisma.newsletterSubscriber.update({ where: { id }, data: { ...data, resendSyncedAt: null } });
  await syncOne(updated);
  return updated;
}

export const confirm = (token) => change("confirm", token, { status: "confirmed", confirmedAt: new Date(), unsubscribedAt: null });
export const unsubscribe = (token) => change("unsubscribe", token, { status: "unsubscribed", unsubscribedAt: new Date() });

// ── Resend Contacts ──────────────────────────────────────────────────────────
async function resend(method, path, body) {
  const key = process.env.RESEND_CONTACTS_API_KEY || process.env.RESEND_API_KEY;
  return fetch(`https://api.resend.com/contacts${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

async function syncOne(row) {
  try {
    const unsubscribed = row.status === "unsubscribed";
    const path = `/${encodeURIComponent(row.email)}`;
    let r = unsubscribed
      ? await resend("PATCH", path, { unsubscribed })
      : await resend("POST", "", { email: row.email, unsubscribed });
    if (!unsubscribed && r.status === 409) r = await resend("PATCH", path, { unsubscribed });
    // Leaving a list they were never copied to is already done.
    if (!r.ok && !(unsubscribed && r.status === 404)) {
      const hint = [401, 403].includes(r.status) ? "The Resend key can't manage contacts. Set RESEND_CONTACTS_API_KEY to a full-access key." : undefined;
      log.warn("newsletter_resend_sync_failed", { status: r.status, hint });
      return false;
    }
    await prisma.newsletterSubscriber.update({ where: { id: row.id }, data: { resendSyncedAt: new Date() } });
    return true;
  } catch (e) {
    log.warn("newsletter_resend_sync_failed", { error: e.message });
    return false;
  }
}

/** Daily: retry what Resend hasn't been told, and forget addresses never confirmed. */
export async function newsletterUpkeep() {
  await prisma.newsletterSubscriber.deleteMany({
    where: { status: "pending", createdAt: { lt: new Date(Date.now() - PENDING_DAYS * 86_400_000) } },
  });
  const waiting = await prisma.newsletterSubscriber.findMany({
    where: { status: { in: ["confirmed", "unsubscribed"] }, resendSyncedAt: null }, orderBy: { createdAt: "asc" }, take: 500,
  });
  for (const row of waiting) if (!(await syncOne(row))) break; // the rest would fail the same way
}
