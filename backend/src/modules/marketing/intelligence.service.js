/**
 * What marketing brought in.
 *
 * Email, signup forms and your site or app are tracked: a won deal is credited
 * to them when its contact clicked an email, sent a form or did something on
 * the site in the 90 days before it closed. Other channels (ads, events, print)
 * aren't tracked, so their campaigns use the spend and results people record.
 */
import prisma from "../../config/database.js";
import { NotFoundError, ValidationError } from "../../lib/errors.js";

const WINDOW_DAYS = 90;
const DAY = 86_400_000;
const TRACKED = { email: "Email", form: "Signup forms", api: "Website and apps" };
export const CAMPAIGN_CHANNELS = {
  email: "Email", paid_search: "Search ads", paid_social: "Social ads", social: "Social posts", display: "Display ads",
  event: "Events", print: "Print and outdoor", sms: "SMS", partner: "Partners", other: "Other",
};
const channelName = (c) => CAMPAIGN_CHANNELS[c] ?? (String(c || "other").replace(/[_-]+/g, " ").replace(/^./, (x) => x.toUpperCase()));

const money = (v) => {
  if (v == null) return null;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(v < 10_000 ? 1 : 0)}k`;
  return `$${Math.round(v)}`;
};
const sum = (rows, f) => rows.reduce((s, r) => s + (f(r) || 0), 0);
const ratio = (a, b, d = 1) => (b > 0 ? +(a / b).toFixed(d) : null);

/** Every won deal with the marketing touches that came before it, oldest first. */
async function wonDeals(tenantId) {
  const deals = await prisma.crmOpportunity.findMany({
    where: { tenantId, status: "won", closedAt: { not: null } },
    select: { id: true, value: true, source: true, contactId: true, closedAt: true },
  });
  const ids = [...new Set(deals.map((d) => d.contactId).filter(Boolean))];
  const events = ids.length ? await prisma.marketingEvent.findMany({
    where: { tenantId, contactId: { in: ids }, OR: [{ type: { in: ["email.clicked", "form.submitted"] } }, { type: { startsWith: "custom:" } }] },
    select: { contactId: true, channel: true, campaignId: true, occurredAt: true }, orderBy: { occurredAt: "asc" },
  }) : [];
  const byContact = new Map();
  for (const e of events) byContact.set(e.contactId, [...(byContact.get(e.contactId) ?? []), e]);
  return deals.map((d) => ({
    ...d,
    touches: (byContact.get(d.contactId) ?? []).filter((e) => e.occurredAt <= d.closedAt && d.closedAt - e.occurredAt <= WINDOW_DAYS * DAY),
  }));
}

/** Campaigns with their results: worked out for email, as recorded for the rest. */
async function campaignResults(tenantId, deals) {
  const [campaigns, sent, clicked, opened] = await Promise.all([
    prisma.marketingCampaign.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, omit: { htmlBody: true, textBody: true } }),
    ...[{ sentAt: { not: null } }, { clickedAt: { not: null } }, { openedAt: { not: null } }].map((w) =>
      prisma.marketingEmailDelivery.groupBy({ by: ["campaignId"], where: { tenantId, ...w }, _count: { _all: true } })),
  ]);
  const count = (rows) => new Map(rows.map((r) => [r.campaignId, r._count._all]));
  const [sentBy, clickedBy, openedBy] = [sent, clicked, opened].map(count);
  const credited = new Map();
  for (const d of deals) {
    const last = d.touches.at(-1);
    if (!last?.campaignId) continue;
    const c = credited.get(last.campaignId) ?? { deals: 0, revenue: 0 };
    credited.set(last.campaignId, { deals: c.deals + 1, revenue: c.revenue + d.value });
  }
  return campaigns.map((c) => {
    const email = c.channel === "email";
    const clicks = email ? clickedBy.get(c.id) ?? 0 : c.clicks;
    const revenue = email ? credited.get(c.id)?.revenue ?? 0 : c.revenue;
    return {
      ...c, channelName: channelName(c.channel), tracked: email, clicks,
      sent: email ? sentBy.get(c.id) ?? 0 : null, opens: email ? openedBy.get(c.id) ?? 0 : c.opens,
      leads: email ? clicks : c.leads, conversions: email ? credited.get(c.id)?.deals ?? 0 : c.conversions, revenue,
      ctr: email && sentBy.get(c.id) ? +((clicks / sentBy.get(c.id)) * 100).toFixed(1) : null,
      openRate: email && sentBy.get(c.id) ? +(((openedBy.get(c.id) ?? 0) / sentBy.get(c.id)) * 100).toFixed(1) : null,
      roi: c.spent > 0 ? Math.round(((revenue - c.spent) / c.spent) * 100) : null,
      budgetFmt: money(c.budget), spentFmt: money(c.spent), revenueFmt: money(revenue),
    };
  });
}

// ── Campaigns ────────────────────────────────────────────────────────────────
export async function listCampaigns(tenantId, params = {}) {
  const all = await campaignResults(tenantId, await wonDeals(tenantId));
  const rows = params.status && params.status !== "all" ? all.filter((c) => c.status === params.status) : all;
  return params.limit ? rows.slice(0, Math.max(1, Number(params.limit) || 50)) : rows;
}

export async function getCampaign(tenantId, id) {
  const c = (await listCampaigns(tenantId)).find((x) => x.id === id);
  if (!c) throw new NotFoundError("Campaign not found");
  return c;
}

function amounts(data, keys, whole) {
  const out = {};
  for (const k of keys) {
    if (data[k] === undefined) continue;
    const n = data[k] === "" || data[k] === null ? 0 : Number(data[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e12 || (whole && (!Number.isInteger(n) || n > 2e9))) throw new ValidationError(`${k[0].toUpperCase()}${k.slice(1)} must be ${whole ? "a whole number" : "an amount"}, 0 or more`);
    out[k] = n;
  }
  return out;
}
function dates(data) {
  const out = {};
  for (const k of ["startDate", "endDate"]) {
    if (data[k] === undefined) continue;
    out[k] = data[k] ? new Date(data[k]) : null;
    if (out[k] && Number.isNaN(out[k].getTime())) throw new ValidationError("That isn't a date");
  }
  if (out.startDate && out.endDate && out.endDate < out.startDate) throw new ValidationError("The end date is before the start date");
  return out;
}
const STATUSES = ["draft", "active", "paused", "completed"];

/** A campaign run outside ExecUI. Email campaigns are made in Email Studio. */
export async function createCampaign(tenantId, data = {}) {
  const name = String(data.name ?? "").trim().slice(0, 160);
  if (!name) throw new ValidationError("Give the campaign a name");
  if (data.channel === "email") throw new ValidationError("Email campaigns are created in Email Studio");
  if (!CAMPAIGN_CHANNELS[data.channel]) throw new ValidationError("Choose a channel");
  const row = await prisma.marketingCampaign.create({
    data: {
      tenantId, name, channel: data.channel, objective: String(data.objective || "lead_generation").slice(0, 60),
      status: STATUSES.includes(data.status) ? data.status : "active",
      ...amounts(data, ["budget", "spent", "revenue"]), ...amounts(data, ["leads", "clicks", "conversions"], true), ...dates(data),
    },
  });
  return getCampaign(tenantId, row.id);
}

export async function updateCampaign(tenantId, id, data = {}) {
  const c = await prisma.marketingCampaign.findFirst({ where: { id, tenantId }, select: { id: true, channel: true } });
  if (!c) throw new NotFoundError("Campaign not found");
  const update = amounts(data, ["budget", "spent"]);
  // An email campaign's status and results come from sending it, not from here.
  if (c.channel !== "email") {
    Object.assign(update, amounts(data, ["revenue"]), amounts(data, ["leads", "clicks", "conversions"], true), dates(data));
    if (data.name !== undefined) {
      update.name = String(data.name).trim().slice(0, 160);
      if (!update.name) throw new ValidationError("Give the campaign a name");
    }
    if (data.channel !== undefined) {
      if (data.channel === "email" || !CAMPAIGN_CHANNELS[data.channel]) throw new ValidationError("Choose a channel");
      update.channel = data.channel;
    }
    if (data.objective !== undefined) update.objective = String(data.objective || "lead_generation").slice(0, 60);
    if (STATUSES.includes(data.status)) update.status = data.status;
  }
  await prisma.marketingCampaign.update({ where: { id: c.id }, data: update });
  return getCampaign(tenantId, c.id);
}

export async function deleteCampaign(tenantId, id) {
  const c = await prisma.marketingCampaign.findFirst({ where: { id, tenantId }, select: { id: true, channel: true } });
  if (!c) throw new NotFoundError("Campaign not found");
  if (c.channel === "email") throw new ValidationError("Delete email campaigns in Email Studio");
  await prisma.marketingCampaign.delete({ where: { id: c.id } });
  return { deleted: true };
}

// ── Channels ─────────────────────────────────────────────────────────────────
function channels(deals, campaigns) {
  const rows = new Map();
  const row = (name) => {
    if (!rows.has(name)) rows.set(name, { channel: name, revenue: 0, spend: 0, conversions: 0, clicks: 0, sent: 0 });
    return rows.get(name);
  };
  for (const d of deals) {
    const last = d.touches.at(-1);
    if (!last) continue;
    const r = row(TRACKED[last.channel] ?? "Website and apps");
    r.revenue += d.value; r.conversions += 1;
  }
  for (const c of campaigns) {
    if (c.tracked && !c.sent && !c.spent) continue; // a draft that never went out
    const r = row(c.channelName);
    r.spend += c.spent; r.clicks += c.clicks; r.sent += c.sent ?? 0;
    if (!c.tracked) { r.revenue += c.revenue; r.conversions += c.conversions; }
  }
  return [...rows.values()].map(({ sent, ...r }) => ({ ...r, roas: ratio(r.revenue, r.spend), ctr: sent ? +((r.clicks / sent) * 100).toFixed(1) : null }))
    .sort((a, b) => b.revenue - a.revenue || b.spend - a.spend);
}

async function everything(tenantId) {
  const deals = await wonDeals(tenantId);
  const campaigns = await campaignResults(tenantId, deals);
  return { deals, campaigns, rows: channels(deals, campaigns) };
}

export const channelPerformance = async (tenantId) => (await everything(tenantId)).rows;

async function journeys(tenantId) {
  const [active, inside] = await Promise.all([
    prisma.marketingJourney.count({ where: { tenantId, status: "active" } }),
    prisma.marketingJourneyEnrollment.findMany({ where: { tenantId, status: { in: ["active", "waiting"] } }, select: { contactId: true }, distinct: ["contactId"] }),
  ]);
  return { activeJourneys: active, liveContacts: inside.length };
}

const headline = (rows) => {
  const [totalRevenue, totalSpend] = [sum(rows, (r) => r.revenue), sum(rows, (r) => r.spend)];
  return { totalRevenue, totalSpend, roas: ratio(totalRevenue, totalSpend), totalRevenueFmt: money(totalRevenue), totalSpendFmt: money(totalSpend) };
};

export async function summary(tenantId) {
  const [{ rows }, j] = await Promise.all([everything(tenantId), journeys(tenantId)]);
  return { ...headline(rows), totalConversions: sum(rows, (r) => r.conversions), ...j };
}

export async function campaignSummary(tenantId) {
  const [{ campaigns, rows }, j] = await Promise.all([everything(tenantId), journeys(tenantId)]);
  const n = (...s) => campaigns.filter((c) => s.includes(c.status)).length;
  return { total: campaigns.length, active: n("active", "running"), paused: n("paused"), completed: n("completed"), scheduled: n("scheduled"), drafts: n("draft"), ...j, ...headline(rows) };
}

/** The last six calendar months, this one included. */
export async function trend(tenantId, now = new Date()) {
  const start = (i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
  const from = start(5);
  const [won, contacts, campaigns] = await Promise.all([
    prisma.crmOpportunity.findMany({ where: { tenantId, status: "won", closedAt: { gte: from } }, select: { value: true, closedAt: true } }),
    prisma.contact.findMany({ where: { tenantId, createdAt: { gte: from } }, select: { createdAt: true } }),
    prisma.marketingCampaign.findMany({ where: { tenantId, spent: { gt: 0 } }, select: { spent: true, startDate: true, sendStartedAt: true, createdAt: true } }),
  ]);
  return Array.from({ length: 6 }, (_, k) => {
    const [a, b] = [start(5 - k), start(4 - k)];
    const inside = (d) => d >= a && d < b;
    const deals = won.filter((d) => inside(d.closedAt));
    return {
      month: a.toLocaleString("en", { month: "short", timeZone: "UTC" }),
      revenue: sum(deals, (d) => d.value), conversions: deals.length,
      leads: contacts.filter((c) => inside(c.createdAt)).length,
      spend: sum(campaigns.filter((c) => inside(c.startDate ?? c.sendStartedAt ?? c.createdAt)), (c) => c.spent),
    };
  });
}

// ── Attribution ──────────────────────────────────────────────────────────────
const MODELS = [
  { name: "Last touch", description: "All of a deal goes to the last thing the customer did before buying", share: (t) => [[t.at(-1), 1]] },
  { name: "First touch", description: "All of a deal goes to the first thing the customer did", share: (t) => [[t[0], 1]] },
  { name: "Even split", description: "A deal is shared equally between everything the customer did", share: (t) => t.map((x) => [x, 1 / t.length]) },
];

export async function models(tenantId) {
  const deals = await wonDeals(tenantId);
  const total = sum(deals, (d) => d.value);
  if (!total) return [];
  return MODELS.map(({ name, description, share }) => {
    const by = {};
    const add = (label, v) => { by[label] = (by[label] ?? 0) + v; };
    for (const d of deals) {
      if (d.touches.length) for (const [t, part] of share(d.touches)) add(TRACKED[t.channel] ?? "Website and apps", d.value * part);
      else add(`No marketing recorded${d.source ? ` (${d.source})` : ""}`, d.value);
    }
    return {
      name, description: `${description}, over the ${WINDOW_DAYS} days before it closed`,
      channels: Object.fromEntries(Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, +((v / total) * 100).toFixed(1)])),
    };
  });
}

export async function ltvCac(tenantId) {
  const { deals, rows } = await everything(tenantId);
  const perCustomer = (list) => {
    const customers = new Set(list.map((d) => d.contactId ?? d.id)).size;
    return customers ? Math.round(sum(list, (d) => d.value) / customers) : null;
  };
  const customers = new Set(deals.map((d) => d.contactId ?? d.id)).size;
  const spend = sum(rows, (r) => r.spend);
  const [ltv, cac] = [perCustomer(deals), customers && spend ? Math.round(spend / customers) : null];
  const sources = [...new Set(deals.map((d) => d.source ?? "Not recorded"))];
  return {
    ltv, cac, customers, ltvCacRatio: ltv != null && cac ? ratio(ltv, cac) : null,
    bySegment: Object.fromEntries(sources.map((s) => [s, perCustomer(deals.filter((d) => (d.source ?? "Not recorded") === s))])),
    cacByChannel: Object.fromEntries(rows.filter((r) => r.spend && r.conversions).map((r) => [r.channel, Math.round(r.spend / r.conversions)])),
  };
}

export async function attributionSummary(tenantId) {
  const [{ rows }, unit] = await Promise.all([everything(tenantId), ltvCac(tenantId)]);
  return { ...headline(rows), avgLtv: unit.ltv, cac: unit.cac };
}

// ── Commerce: won deals seen as orders ───────────────────────────────────────
export async function orders(tenantId) {
  const deals = await prisma.crmOpportunity.findMany({
    where: { tenantId, status: "won" }, orderBy: { closedAt: "desc" }, take: 500,
    select: { id: true, name: true, value: true, source: true, closedAt: true, contact: { select: { id: true, name: true, company: true } } },
  });
  return deals.map((o) => ({
    id: o.id, number: o.id.slice(0, 8).toUpperCase(), name: o.name, customer: o.contact?.company || o.contact?.name || null,
    value: o.value, channel: o.source ?? "Not recorded", date: o.closedAt,
  }));
}

export async function commerce(tenantId) {
  const rows = await prisma.crmOpportunity.groupBy({ by: ["source"], where: { tenantId, status: "won" }, _count: { _all: true }, _sum: { value: true } });
  const channelMatrix = rows.map((r) => ({ channel: r.source ?? "Not recorded", orders: r._count._all, revenue: r._sum.value ?? 0 })).sort((a, b) => b.revenue - a.revenue);
  const [totalRevenue, totalOrders] = [sum(channelMatrix, (c) => c.revenue), sum(channelMatrix, (c) => c.orders)];
  return { totalRevenue, totalOrders, avgOrderValue: totalOrders ? Math.round(totalRevenue / totalOrders) : null, totalRevenueFmt: money(totalRevenue), channelMatrix };
}
