/**
 * Web campaigns: a banner or a corner popup on the organization's own website.
 *
 * The site carries one script tag (the snippet). It shows the active campaign
 * that matches the page and reports that it was seen or clicked, once a visit.
 * It renders plain text only, sets no cookies, and sends nothing about the
 * visitor: just which campaign, which version and what happened.
 */
import crypto from "crypto";
import prisma from "../../../config/database.js";
import { NotFoundError, ValidationError } from "../../../lib/errors.js";
import { brandingFor } from "../../settings/settings.service.js";
import { compare, rate } from "../stats.js";
import { snippetSource } from "./snippet.js";

const PLACEMENTS = ["banner", "popup"];

/** What's true right now, taking the dates into account. */
function stateOf(c, now = new Date()) {
  if (c.status !== "active") return c.status;
  if (c.endsAt && c.endsAt <= now) return "ended";
  return c.startsAt && c.startsAt > now ? "scheduled" : "active";
}

function shape(c) {
  const a = { visitors: c.viewsA, conversions: c.clicksA };
  const b = { visitors: c.viewsB, conversions: c.clicksB };
  const test = c.versionB ? compare(a, b) : { lift: null, confidence: null, decided: false };
  return {
    id: c.id, name: c.name, status: c.status, state: stateOf(c), placement: c.placement, pagePath: c.pagePath,
    headline: c.headline, body: c.body, buttonText: c.buttonText, buttonUrl: c.buttonUrl, versionB: c.versionB,
    startsAt: c.startsAt, endsAt: c.endsAt, createdAt: c.createdAt,
    views: c.viewsA + c.viewsB, clicks: c.clicksA + c.clicksB, rate: rate(c.clicksA + c.clicksB, c.viewsA + c.viewsB),
    a: { views: c.viewsA, clicks: c.clicksA, rate: rate(c.clicksA, c.viewsA) },
    b: c.versionB ? { views: c.viewsB, clicks: c.clicksB, rate: rate(c.clicksB, c.viewsB) } : null,
    ...test,
  };
}

const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function link(v) {
  const s = String(v ?? "").trim().slice(0, 1000);
  if (!s) return null;
  if (/^\/(?![/\\])/.test(s)) return s;
  try { if (["http:", "https:"].includes(new URL(s).protocol)) return s; } catch { /* reported below */ }
  throw new ValidationError("The button link must start with https:// or be a page on your site, like /pricing");
}
function page(v) {
  const s = String(v ?? "").trim() || "*";
  if (s === "*" || /^\/[^\s?#*]*\*?$/.test(s)) return s.slice(0, 300);
  throw new ValidationError("Pages are * for every page, /pricing for one page, or /blog/* for everything under it");
}
const date = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ValidationError("That isn't a date and time");
  return d;
};

function clean(body, prior = {}) {
  const v = { ...prior, ...body };
  const data = {
    name: line(v.name, 160), placement: PLACEMENTS.includes(v.placement) ? v.placement : "banner", pagePath: page(v.pagePath),
    headline: line(v.headline, 120), body: line(v.body, 300) || null,
    buttonText: line(v.buttonText, 40) || null, buttonUrl: link(v.buttonUrl),
    startsAt: date(v.startsAt), endsAt: date(v.endsAt), versionB: null,
  };
  if (!data.name) throw new ValidationError("Give the campaign a name");
  if (!data.headline) throw new ValidationError("Write a headline");
  if (!!data.buttonText !== !!data.buttonUrl) throw new ValidationError("A button needs both its text and its link");
  if (data.startsAt && data.endsAt && data.endsAt <= data.startsAt) throw new ValidationError("The end is before the start");
  if (v.versionB) {
    const b = { headline: line(v.versionB.headline, 120), body: line(v.versionB.body, 300) || null, buttonText: line(v.versionB.buttonText, 40) || null };
    if (!b.headline) throw new ValidationError("Write a headline for version B");
    if (!data.buttonUrl) throw new ValidationError("Comparing two versions needs a button, because clicks decide which is better");
    data.versionB = b;
  }
  return data;
}

async function load(tenantId, id) {
  const c = await prisma.marketingWebCampaign.findFirst({ where: { id, tenantId } });
  if (!c) throw new NotFoundError("Campaign not found");
  return c;
}

export async function list(tenantId) {
  return (await prisma.marketingWebCampaign.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })).map((c) => shape(c));
}

export async function create(tenantId, userId, body = {}) {
  return shape(await prisma.marketingWebCampaign.create({ data: { ...clean(body), tenantId, createdById: userId } }));
}

export async function update(tenantId, id, body = {}) {
  const c = await load(tenantId, id);
  const data = clean(body, c);
  // Counts belong to the wording people saw. New wording starts a new count.
  const said = (x) => JSON.stringify([x.headline, x.body, x.buttonText, x.versionB && [x.versionB.headline, x.versionB.body, x.versionB.buttonText]]);
  const reset = said(c) !== said(data) ? { viewsA: 0, clicksA: 0, viewsB: 0, clicksB: 0 } : {};
  return shape(await prisma.marketingWebCampaign.update({ where: { id: c.id }, data: { ...data, ...reset } }));
}

export async function setStatus(tenantId, userId, id, status) {
  const c = await load(tenantId, id);
  if (!["active", "paused"].includes(status)) throw new ValidationError("A campaign can be started or paused");
  if (status === "active" && c.endsAt && c.endsAt <= new Date()) throw new ValidationError("This campaign's end date has passed. Change it first.");
  const row = await prisma.marketingWebCampaign.update({ where: { id: c.id }, data: { status } });
  await prisma.auditLog.create({ data: { tenantId, userId, action: `marketing.web_campaign.${status === "active" ? "started" : "paused"}`, resource: "marketing", resourceId: c.id, detail: `${c.name} (${c.placement}, pages ${c.pagePath})` } });
  return shape(row);
}

export async function remove(tenantId, id) {
  const c = await load(tenantId, id);
  await prisma.marketingWebCampaign.delete({ where: { id: c.id } });
  return { deleted: true };
}

export async function metrics(tenantId) {
  const [rows, snippet] = await Promise.all([list(tenantId), prisma.marketingWebSnippet.findUnique({ where: { tenantId } })]);
  const views = rows.reduce((s, c) => s + c.views, 0);
  const clicks = rows.reduce((s, c) => s + c.clicks, 0);
  const lifts = rows.filter((c) => c.decided && c.lift != null).map((c) => c.lift);
  return {
    total: rows.length, active: rows.filter((c) => c.state === "active").length, impressions: views, clicks, clickRate: rate(clicks, views),
    lift: lifts.length ? +(lifts.reduce((a, b) => a + b, 0) / lifts.length).toFixed(1) : null,
    installed: !!snippet?.lastSeenAt, lastSeenAt: snippet?.lastSeenAt ?? null, lastHost: snippet?.lastHost ?? null,
  };
}

/** The organization's script tag, created the first time it's asked for. */
export async function snippet(tenantId, origin) {
  const row = await prisma.marketingWebSnippet.upsert({
    where: { tenantId }, update: {}, create: { tenantId, publicKey: `web_${crypto.randomBytes(15).toString("base64url")}` },
  });
  return { tag: `<script async src="${origin}/api/public/marketing/web/${row.publicKey}.js"></script>`, lastSeenAt: row.lastSeenAt, lastHost: row.lastHost };
}

// ── Public side ──────────────────────────────────────────────────────────────
export const findSnippet = (publicKey) => prisma.marketingWebSnippet.findUnique({ where: { publicKey: String(publicKey) } });

/** The script for one site, with the campaigns running now inside it. */
export async function script(site, host) {
  const now = new Date();
  const [rows, brand] = await Promise.all([
    prisma.marketingWebCampaign.findMany({ where: { tenantId: site.tenantId, status: "active" }, orderBy: { createdAt: "desc" }, take: 50 }),
    brandingFor(site.tenantId),
  ]);
  if (!site.lastSeenAt || now - site.lastSeenAt > 5 * 60_000 || (host && host !== site.lastHost)) {
    await prisma.marketingWebSnippet.update({ where: { tenantId: site.tenantId }, data: { lastSeenAt: now, ...(host ? { lastHost: host.slice(0, 200) } : {}) } });
  }
  const live = rows.filter((c) => stateOf(c, now) === "active").map((c) => ({
    id: c.id, at: c.placement, page: c.pagePath, url: c.buttonUrl,
    a: { h: c.headline, t: c.body, b: c.buttonText }, b: c.versionB ? { h: c.versionB.headline, t: c.versionB.body, b: c.versionB.buttonText } : null,
  }));
  return snippetSource(live, /^#[0-9a-f]{6}$/i.test(brand.primaryColor ?? "") ? brand.primaryColor : "#111827");
}

export async function recordHit(site, { id, v, what }) {
  const version = v === "B" ? "B" : "A";
  if (!["view", "click"].includes(what)) return 0;
  const { count } = await prisma.marketingWebCampaign.updateMany({
    where: { id: String(id), tenantId: site.tenantId, status: "active" },
    data: { [`${what}s${version}`]: { increment: 1 } },
  });
  return count;
}
