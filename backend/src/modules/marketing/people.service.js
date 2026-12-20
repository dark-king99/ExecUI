/**
 * What is known about each person: the CRM contact, what they agreed to, what
 * they did, what they bought and what they asked for. The engagement score and
 * the customer signals are worked out from that by the rules below, and every
 * screen that shows a score also shows the reasons for it.
 */
import prisma from "../../config/database.js";
import { NotFoundError } from "../../lib/errors.js";

const DAY = 86_400_000;
const LIMIT = 2000;
const daysTo = (d) => Math.ceil((new Date(d).getTime() - Date.now()) / DAY);

export const SCORE_RULES = [
  { id: "form", label: "Sent a signup form in the last 90 days", points: 25, test: (p) => p.did.form > 0 },
  { id: "click", label: "Clicked an email in the last 90 days", points: 20, test: (p) => p.did.click > 0 },
  { id: "open", label: "Opened 3 or more emails in the last 90 days", points: 10, test: (p) => p.did.open >= 3 },
  { id: "site", label: "Did something on your site or app in the last 90 days", points: 15, test: (p) => p.did.custom > 0 },
  { id: "deal", label: "Has an open deal", points: 20, test: (p) => p.openDeals > 0 },
  { id: "known", label: "Company and job title are known", points: 10, test: (p) => !!(p.company && p.jobTitle) },
  { id: "quiet", label: "No activity for 30 days", points: -15, test: (p) => !!p.lastActivity && Date.now() - p.lastActivity > 30 * DAY },
  { id: "left", label: "Unsubscribed or complained", points: -20, test: (p) => ["unsubscribed", "complained"].includes(p.consent) },
];
export const grade = (score) => (score >= 70 ? "A" : score >= 45 ? "B" : score >= 20 ? "C" : "D");
export const getScoreRules = () => SCORE_RULES.map(({ id, label, points }) => ({ id, label, points }));

async function facts(tenantId, where = {}, take = LIMIT) {
  const contacts = await prisma.contact.findMany({
    where: { tenantId, ...where }, orderBy: { createdAt: "desc" }, take,
    select: {
      id: true, name: true, email: true, phone: true, company: true, jobTitle: true, createdAt: true,
      opportunities: { select: { id: true, name: true, value: true, status: true, stage: true, closedAt: true, renewalDate: true, createdAt: true } },
      marketingConsents: { where: { channel: "email" }, select: { status: true } },
    },
  });
  const ids = contacts.map((c) => c.id);
  const events = ids.length ? await prisma.marketingEvent.groupBy({
    by: ["contactId", "type"], where: { tenantId, contactId: { in: ids }, occurredAt: { gte: new Date(Date.now() - 90 * DAY) } }, _count: { _all: true }, _max: { occurredAt: true },
  }) : [];
  const did = new Map();
  for (const e of events) {
    const kind = { "email.opened": "open", "email.clicked": "click", "form.submitted": "form" }[e.type] ?? (e.type.startsWith("custom:") ? "custom" : null);
    if (!kind) continue; // being sent an email isn't something the person did
    const p = did.get(e.contactId) ?? { open: 0, click: 0, form: 0, custom: 0, last: 0 };
    p[kind] += e._count._all;
    p.last = Math.max(p.last, e._max.occurredAt.getTime());
    did.set(e.contactId, p);
  }
  return contacts.map((c) => {
    const won = c.opportunities.filter((o) => o.status === "won");
    const activity = did.get(c.id) ?? { open: 0, click: 0, form: 0, custom: 0, last: 0 };
    const p = {
      id: c.id, name: c.name, email: c.email, phone: c.phone, company: c.company, jobTitle: c.jobTitle, createdAt: c.createdAt,
      consent: c.marketingConsents[0]?.status ?? null, did: activity, lastActivity: activity.last || null,
      openDeals: c.opportunities.filter((o) => o.status === "active").length, won, revenue: won.reduce((s, o) => s + o.value, 0),
    };
    const hits = SCORE_RULES.filter((r) => r.test(p));
    p.score = Math.max(0, Math.min(100, hits.reduce((s, r) => s + r.points, 0)));
    p.reasons = hits.map((r) => ({ label: r.label, points: r.points }));
    p.grade = grade(p.score);
    p.stage = won.length ? "Customer" : p.openDeals ? "In a deal" : activity.last ? "Engaged" : "Prospect";
    return p;
  });
}

const row = ({ id, name, email, company, jobTitle, score, reasons, grade: g, stage, consent, lastActivity, revenue }) =>
  ({ id, name, email, company, jobTitle, score, reasons, grade: g, stage, consent, lastActivity: lastActivity ? new Date(lastActivity) : null, revenue });

export async function listPeople(tenantId) {
  const [people, total] = await Promise.all([facts(tenantId), prisma.contact.count({ where: { tenantId } })]);
  return { people: people.map(row).sort((a, b) => b.score - a.score), total, rules: getScoreRules() };
}

// ── Signals ──────────────────────────────────────────────────────────────────
export async function signals(tenantId) {
  const people = await facts(tenantId);
  const tickets = await prisma.crmTicket.findMany({ where: { tenantId, status: { in: ["open", "in_progress", "pending"] } }, select: { contactId: true, contactEmail: true, priority: true } });
  const openTickets = (p) => tickets.filter((t) => t.contactId === p.id || (t.contactEmail && t.contactEmail.toLowerCase() === p.email.toLowerCase()));
  const out = { atRisk: [], upsell: [], ready: [] };
  const recent = (p, days) => !!p.lastActivity && Date.now() - p.lastActivity <= days * DAY;
  for (const p of people) {
    const base = { id: p.id, name: p.name, company: p.company, email: p.email, value: p.revenue, score: p.score };
    if (p.won.length) {
      const reasons = [];
      const renewal = p.won.filter((o) => o.closedAt).map((o) => daysTo(o.renewalDate ?? new Date(new Date(o.closedAt).setUTCFullYear(o.closedAt.getUTCFullYear() + 1)))).sort((a, b) => a - b)[0];
      const urgent = openTickets(p);
      if (renewal != null && renewal <= 60) reasons.push(renewal < 0 ? `Renewal date passed ${-renewal} days ago` : `Renews in ${renewal} days`);
      if (urgent.length) reasons.push(`${urgent.length} open support ticket${urgent.length === 1 ? "" : "s"}${urgent.some((t) => ["high", "urgent"].includes(t.priority)) ? ", at least one urgent" : ""}`);
      if (["unsubscribed", "complained"].includes(p.consent)) reasons.push(p.consent === "complained" ? "Marked your email as spam" : "Unsubscribed from email");
      if (renewal != null && renewal <= 60 && !recent(p, 30)) reasons.push("No activity for 30 days");
      // One thing on its own is normal; a near renewal or two things together isn't.
      if ((renewal != null && renewal <= 30) || reasons.length > 1) out.atRisk.push({ ...base, reasons, weight: reasons.length });
      else if (!p.openDeals && recent(p, 30) && p.score >= 20) out.upsell.push({ ...base, reasons: p.reasons.filter((r) => r.points > 0).map((r) => r.label), weight: p.score });
    } else if (!p.openDeals && p.score >= 45) {
      out.ready.push({ ...base, reasons: p.reasons.filter((r) => r.points > 0).map((r) => r.label), weight: p.score });
    }
  }
  const top = (list) => list.sort((a, b) => b.weight - a.weight || b.value - a.value).map(({ weight: _w, ...x }) => x);
  return {
    counts: { atRisk: out.atRisk.length, upsell: out.upsell.length, ready: out.ready.length, customers: people.filter((p) => p.won.length).length, people: people.length },
    atRiskValue: out.atRisk.reduce((s, x) => s + x.value, 0),
    atRisk: top(out.atRisk).slice(0, 50), upsell: top(out.upsell).slice(0, 50), ready: top(out.ready).slice(0, 50),
  };
}

// ── One person ───────────────────────────────────────────────────────────────
export async function searchProfiles(tenantId, params = {}) {
  const q = String(params.q ?? "").trim().slice(0, 100);
  const has = (f) => ({ [f]: { contains: q, mode: "insensitive" } });
  const people = await facts(tenantId, q ? { OR: [has("name"), has("email"), has("company")] } : {}, 30);
  return people.map(row);
}

const EVENT = {
  "email.sent": "Email sent", "email.delivered": "Email delivered", "email.opened": "Opened an email", "email.clicked": "Clicked an email", "email.bounced": "Email bounced",
  "email.complained": "Marked an email as spam", "email.unsubscribed": "Unsubscribed", "consent.changed": "Email consent changed", "form.submitted": "Sent a signup form",
};
const eventName = (t) => EVENT[t] ?? t.replace(/^custom:/, "").replace(/[._-]+/g, " ").replace(/^./, (c) => c.toUpperCase());

export async function getProfile(tenantId, id) {
  const [p] = await facts(tenantId, { id: String(id) }, 1);
  if (!p) throw new NotFoundError("Person not found");
  const [events, consents, deals, tickets, audiences, journeys, duplicates] = await Promise.all([
    prisma.marketingEvent.findMany({ where: { tenantId, contactId: p.id }, orderBy: { occurredAt: "desc" }, take: 40, select: { type: true, occurredAt: true } }),
    prisma.marketingConsent.findMany({ where: { tenantId, contactId: p.id }, select: { channel: true, status: true, source: true, evidence: true, updatedAt: true } }),
    prisma.crmOpportunity.findMany({ where: { tenantId, contactId: p.id }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, name: true, value: true, status: true, createdAt: true, closedAt: true } }),
    prisma.crmTicket.findMany({ where: { tenantId, OR: [{ contactId: p.id }, { contactEmail: { equals: p.email, mode: "insensitive" } }] }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, subject: true, status: true, createdAt: true } }),
    prisma.marketingAudienceMember.findMany({ where: { tenantId, contactId: p.id }, select: { audience: { select: { id: true, name: true } } } }),
    prisma.marketingJourneyEnrollment.findMany({ where: { tenantId, contactId: p.id }, orderBy: { enteredAt: "desc" }, take: 10, select: { status: true, journey: { select: { id: true, name: true } } } }),
    prisma.contact.findMany({
      where: { tenantId, id: { not: p.id }, OR: [{ email: { equals: p.email, mode: "insensitive" } }, ...(p.phone ? [{ phone: p.phone }] : []), ...(p.company ? [{ name: { equals: p.name, mode: "insensitive" }, company: { equals: p.company, mode: "insensitive" } }] : [])] },
      take: 10, select: { id: true, name: true, email: true },
    }),
  ]);
  const timeline = [
    ...events.map((e) => ({ what: eventName(e.type), at: e.occurredAt })),
    ...deals.flatMap((d) => [{ what: `Deal opened: ${d.name}`, at: d.createdAt }, ...(d.closedAt ? [{ what: `Deal ${d.status}: ${d.name}`, at: d.closedAt }] : [])]),
    ...tickets.map((t) => ({ what: `Support ticket: ${t.subject}`, at: t.createdAt })),
    { what: "Added to the CRM", at: p.createdAt },
  ].sort((a, b) => b.at - a.at).slice(0, 50);
  return { ...row(p), phone: p.phone, firstSeen: p.createdAt, consents, deals, tickets, audiences: audiences.map((a) => a.audience), journeys: journeys.map((j) => ({ ...j.journey, status: j.status })), duplicates, timeline };
}
