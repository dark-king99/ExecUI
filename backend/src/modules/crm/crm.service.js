import { randomUUID } from "node:crypto";
import prisma from "../../config/database.js";
import { notify } from "../notifications/notifications.service.js";
import { assistText } from "../../lib/aiAssist.js";
import { targets, quarterDeals, rollup, pctOf } from "./crm.targets.service.js";
import { ValidationError, ConflictError } from "../../lib/errors.js";

// Bell notification for a task assigned to someone else. Fire-and-forget —
// a notify failure never blocks the task itself.
async function notifyTaskAssignee(tenantId, task, actorId) {
  try {
    if (!task?.userId || task.userId === actorId) return;
    const actor = actorId ? await prisma.user.findUnique({ where: { id: actorId } }) : null;
    await notify({
      tenantId,
      userId: task.userId,
      type: "task",
      title: "New CRM task assigned to you",
      body: `${task.title}${task.due_date ? ` · due ${new Date(task.due_date).toLocaleDateString()}` : ""}`,
      link: "/crm/activities",
      actorName: actor ? `${actor.firstName} ${actor.lastName}`.trim() : null,
    });
  } catch { /* ignore */ }
}

// ── Stage helpers ─────────────────────────────────────────────────────────────
const DEAL_STAGE_MAP = {
  prospecting: "Discovery", qualification: "Qualified", proposal: "Proposal",
  negotiation: "Negotiation", closed_won: "Closed Won", closed_lost: "Closed Lost",
};
const OPP_STAGE_MAP = {
  prospecting: "Prospecting", qualification: "Qualified", proposal: "Proposal",
  negotiation: "Negotiation", closed_won: "Closed Won", closed_lost: "Closed Lost",
};
const LEAD_STAGE_MAP = {
  prospecting: "New", qualification: "Qualified", proposal: "Proposal",
  negotiation: "Negotiation", closed_won: "Closed Won", closed_lost: "Closed Lost",
};
// What a lead can be while it's still being worked, and the deal stage behind it.
// "Contacted" and "Demo Booked" have no stage of their own, so the label is
// stored too; without it both were saved and then shown as something else.
const LEAD_STATUS = { New: "prospecting", Contacted: "prospecting", Qualified: "qualification", "Demo Booked": "qualification" };
const LEAD_STAGES = ["prospecting", "qualification"];
const leadLabel = (o) => (o.leadStatus && LEAD_STATUS[o.leadStatus] === o.stage ? o.leadStatus : LEAD_STAGE_MAP[o.stage] ?? "New");
const leadFields = (stage) => {
  const label = Object.keys(LEAD_STATUS).find((k) => k.toLowerCase() === String(stage).toLowerCase());
  return { stage: label ? LEAD_STATUS[label] : toDbStage(stage), leadStatus: label ?? null };
};

const toDbStage = (stage = "") => {
  const map = {
    discovery: "prospecting", prospecting: "prospecting",
    new: "prospecting", contacted: "prospecting",
    qualified: "qualification", qualification: "qualification", "demo booked": "qualification",
    proposal: "proposal", negotiation: "negotiation",
    "closed won": "closed_won", closed_won: "closed_won",
    "closed lost": "closed_lost", closed_lost: "closed_lost",
  };
  return map[stage.toLowerCase().replace(/_/g, " ")] ?? "prospecting";
};

const fmtValue = (v) => {
  if (!v && v !== 0) return "—";
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(0)}k`;
  return `$${v}`;
};

const extractAccount = (name = "") => {
  const descriptors = new Set([
    "Enterprise", "Platform", "Cloud", "Mobile", "Retail", "Data", "AI", "SaaS",
    "Contract", "License", "Integration", "Migration", "Upgrade", "Expansion",
    "Suite", "Warehousing", "Annual", "Renewal", "Deal", "Opportunity",
  ]);
  const words = name.split(" ");
  const parts = [];
  for (const w of words) {
    if (descriptors.has(w)) break;
    parts.push(w);
    if (parts.length >= 3) break;
  }
  return parts.join(" ") || name;
};

const oppInclude = {
  owner: { select: { firstName: true, lastName: true, email: true } },
  contact: { select: { id: true, name: true, email: true, company: true } },
};

const notFound = (what) => Object.assign(new Error(`${what} not found`), { status: 404 });

/** A contact id from a request: must be one of this tenant's contacts (or empty). */
async function contactRef(tenantId, raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  const c = await prisma.contact.findFirst({ where: { id: String(raw), tenantId }, select: { id: true } });
  if (!c) throw Object.assign(new Error("That contact doesn't exist in this workspace"), { status: 400 });
  return c.id;
}

/** Record a deal change on the deal's own audit trail (Deal Room → Audit). */
function auditDeal(tenantId, actorId, dealId, action, detail) {
  if (!actorId) return Promise.resolve();
  return prisma.auditLog.create({
    data: { tenantId, userId: actorId, action, resource: "deal", resourceId: dealId, detail: String(detail).slice(0, 300) },
  }).catch(() => {});
}

const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
/** A calendar date from a form ("2027-03-31"), null to clear, undefined to leave alone. */
function dateField(raw, what) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(d.getTime())) throw new ValidationError(`${what} isn't a valid date`);
  return d;
}
function amount(raw, what, max = 1e12) {
  const n = Number(raw);
  if (raw === "" || raw === null || !Number.isFinite(n) || n < 0 || n > max) throw new ValidationError(`${what} must be ${max === 100 ? "between 0 and 100" : "a positive amount"}`);
  return n;
}
async function ownerRef(tenantId, id) {
  if (id === undefined) return undefined;
  if (!(await prisma.user.findFirst({ where: { id: String(id), tenantId, isActive: true }, select: { id: true } }))) throw new ValidationError("The owner must be an active member of this workspace");
  return String(id);
}

const dealShape = (o) => ({
  id: o.id, name: o.name,
  // The linked contact; deals without one fall back to the name's prefix for display only.
  account: o.contact?.name ?? extractAccount(o.name),
  contactId: o.contactId ?? null,
  owner: o.owner ? `${o.owner.firstName} ${o.owner.lastName}` : null,
  ownerId: o.ownerId,
  stage: DEAL_STAGE_MAP[o.stage] ?? o.stage,
  value: fmtValue(o.value), rawValue: o.value ?? 0,
  probability: o.probability ?? 0, status: o.status,
  // When it closed, or when it's expected to. (This used to be the last edit.)
  closeDate: day(o.closedAt ?? o.expectedCloseDate),
  expectedCloseDate: day(o.expectedCloseDate), closedAt: o.closedAt,
  closeReason: o.closeReason, renewalDate: day(o.renewalDate), source: o.source,
  createdAt: o.createdAt, updatedAt: o.updatedAt,
});

const oppShape = (o) => ({
  ...dealShape(o),
  stage: OPP_STAGE_MAP[o.stage] ?? o.stage,
});

// ── Lead score ───────────────────────────────────────────────────────────────
// Worked out from what's recorded about the lead, never typed in. The Scoring
// screen shows this same list, so what it explains is what happens.
const DAY = 86_400_000;
export const SCORING_RULES = [
  { id: "base", label: "Every lead starts with", points: 20, test: () => true },
  { id: "contacted", label: "Contacted", points: 10, test: (o) => leadLabel(o) === "Contacted" },
  { id: "qualified", label: "Qualified", points: 25, test: (o) => leadLabel(o) === "Qualified" },
  { id: "demo", label: "Demo booked", points: 35, test: (o) => leadLabel(o) === "Demo Booked" },
  { id: "contact", label: "Linked to a contact", points: 10, test: (o) => !!o.contactId },
  { id: "value", label: "Has an estimated value", points: 5, test: (o) => o.value > 0 },
  { id: "warm", label: "Came to you (inbound, website or referral)", points: 10, test: (o) => ["Inbound", "Website", "Referral"].includes(o.source ?? "Inbound") },
  { id: "engaged", label: "Emailed or met with you in the last 14 days", points: 20, test: (o, ctx) => ctx.engaged.has(o.contactId) },
  { id: "stale", label: "No change for 14 days", points: -15, test: (o) => Date.now() - new Date(o.updatedAt).getTime() > 14 * DAY },
];
function scoreOf(o, ctx) {
  const hits = SCORING_RULES.filter((r) => r.test(o, ctx));
  return { score: Math.max(0, Math.min(100, hits.reduce((s, r) => s + r.points, 0))), reasons: hits.filter((r) => r.id !== "base").map((r) => r.label) };
}
/** Contacts with a logged email or meeting in the last 14 days. */
async function scoringContext(tenantId, rows) {
  const ids = [...new Set(rows.map((o) => o.contactId).filter(Boolean))];
  if (!ids.length) return { engaged: new Set() };
  const since = new Date(Date.now() - 14 * DAY);
  const [mail, meetings] = await Promise.all([
    prisma.mailActivity.findMany({ where: { tenantId, contactId: { in: ids }, occurredAt: { gte: since } }, select: { contactId: true }, distinct: ["contactId"] }),
    prisma.crmFollowUp.findMany({ where: { tenantId, contactId: { in: ids }, status: "completed", scheduled_date: { gte: since } }, select: { contactId: true } }),
  ]);
  return { engaged: new Set([...mail, ...meetings].map((x) => x.contactId)) };
}
export const getScoringRules = () => SCORING_RULES.map(({ id, label, points }) => ({ id, label, points }));

const leadShape = (o, ctx) => {
  const { score, reasons } = scoreOf(o, ctx);
  return {
    id: o.id, name: o.name,
    company: o.contact?.company ?? o.contact?.name ?? extractAccount(o.name),
    email: o.contact?.email ?? null,
    stage: leadLabel(o), score, scoreReasons: reasons,
    source: o.source ?? "Inbound",
    value: fmtValue(o.value), rawValue: o.value ?? 0, probability: o.probability ?? 0,
    owner: o.owner ? `${o.owner.firstName} ${o.owner.lastName}` : null, ownerId: o.ownerId,
    contactId: o.contactId ?? null, contact: o.contact?.name ?? null,
    expectedCloseDate: day(o.expectedCloseDate),
    status: o.status, createdAt: o.createdAt,
  };
};
const oneLead = async (tenantId, o) => leadShape(o, await scoringContext(tenantId, [o]));

// ── Customers (Contact model) ─────────────────────────────────────────────────
export const listCustomers = (tenantId) =>
  prisma.contact.findMany({ where: { tenantId } });

export const getCustomer = (tenantId, id) =>
  prisma.contact.findFirst({ where: { id, tenantId } });

const PARTNER_TYPES = ["Reseller", "Referral", "Technology", "Implementation"];
const PARTNER_TIERS = ["Gold", "Silver", "Bronze"];
function contactFields(data, { creating = false } = {}) {
  const out = {};
  const text = (k, max) => { if (data[k] !== undefined) out[k] = String(data[k] ?? "").trim().slice(0, max) || null; };
  if (creating || data.name !== undefined) {
    out.name = String(data.name ?? "").trim().slice(0, 200);
    if (!out.name) throw new ValidationError("A name is required");
  }
  if (creating || data.email !== undefined) {
    out.email = String(data.email ?? "").trim().toLowerCase();
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new ValidationError("Enter a valid email address");
  }
  text("phone", 40); text("company", 160); text("jobTitle", 120);
  if (data.partnerType !== undefined) {
    if (data.partnerType && !PARTNER_TYPES.includes(data.partnerType)) throw new ValidationError("Unknown partner type");
    out.partnerType = data.partnerType || null;
    if (!out.partnerType) out.partnerTier = null;
  }
  if (data.partnerTier !== undefined && out.partnerType !== null) {
    if (data.partnerTier && !PARTNER_TIERS.includes(data.partnerTier)) throw new ValidationError("Unknown partner tier");
    out.partnerTier = data.partnerTier || null;
  }
  return out;
}

export const createCustomer = (tenantId, data) =>
  prisma.contact.create({
    data: {
      ...contactFields(data, { creating: true }),
      key: data.key || `contact-${randomUUID()}`,
      tenantId,
    },
  });

export const updateCustomer = (tenantId, id, data) =>
  prisma.contact.update({ where: { id, tenantId }, data: contactFields(data) });

export const deleteCustomer = (tenantId, id) =>
  prisma.contact.delete({ where: { id, tenantId } });

// ── Deals ─────────────────────────────────────────────────────────────────────
export const listDeals = async (tenantId, params = {}) => {
  const where = { tenantId };
  if (params.stage) where.stage = toDbStage(params.stage);
  if (params.ownerId) where.ownerId = params.ownerId;
  const rows = await prisma.crmOpportunity.findMany({
    where, include: oppInclude,
    orderBy: { createdAt: "desc" },
  });
  return rows.map(dealShape);
};

export const getDeal = async (tenantId, id) => {
  const o = await prisma.crmOpportunity.findFirst({ where: { id, tenantId }, include: oppInclude });
  return o ? dealShape(o) : null;
};

export const createDeal = async (tenantId, data, actorId = null) => {
  if (!String(data.name ?? "").trim()) throw new ValidationError("A name is required");
  const contactId = await contactRef(tenantId, data.contactId);
  const expectedCloseDate = dateField(data.expectedCloseDate, "Expected close date");
  const o = await prisma.crmOpportunity.create({
    data: {
      name: data.name,
      stage: toDbStage(data.stage ?? "Discovery"),
      value: Number(data.value) || 0,
      probability: Number(data.probability) || 0,
      tenantId,
      ...(data.source ? { source: String(data.source).slice(0, 60) } : {}),
      ...(expectedCloseDate ? { expectedCloseDate } : {}),
      ...(contactId ? { contactId } : {}),
      ...(data.ownerId ? { ownerId: data.ownerId } : {}),
    },
    include: oppInclude,
  });
  await auditDeal(tenantId, actorId, o.id, "deal_created", `Deal created in ${DEAL_STAGE_MAP[o.stage] ?? o.stage}${o.contact ? ` with ${o.contact.name}` : ""}`);
  return dealShape(o);
};

export const updateDeal = async (tenantId, id, data, actorId = null) => {
  const before = await prisma.crmOpportunity.findFirst({ where: { id, tenantId }, include: oppInclude });
  if (!before) throw notFound("Deal");
  const update = {};
  if (data.name !== undefined) {
    update.name = String(data.name ?? "").trim().slice(0, 200);
    if (!update.name) throw new ValidationError("A name is required");
  }
  // Closing or reopening sets status and the close date in the database itself
  // (migration deal_outcome_in_step), so every way of writing a deal agrees.
  if (data.stage !== undefined) {
    update.stage = toDbStage(data.stage);
    const wasClosed = before.status !== "active";
    if (wasClosed && !update.stage.startsWith("closed_") && data.probability === undefined) update.probability = 50;
  }
  if (data.value !== undefined) update.value = amount(data.value, "Value");
  if (data.probability !== undefined) update.probability = Math.round(amount(data.probability, "Probability", 100));
  if (data.status !== undefined && data.stage === undefined) update.status = data.status;
  if (data.ownerId !== undefined) update.ownerId = await ownerRef(tenantId, data.ownerId);
  if (data.closeReason !== undefined) update.closeReason = String(data.closeReason ?? "").trim().slice(0, 300) || null;
  if (data.source !== undefined) update.source = data.source || null;
  const expected = dateField(data.expectedCloseDate, "Expected close date");
  if (expected !== undefined) update.expectedCloseDate = expected;
  const renewal = dateField(data.renewalDate, "Renewal date");
  if (renewal !== undefined) {
    if (renewal && (update.stage ?? before.stage) !== "closed_won") throw new ValidationError("Only a won deal has a renewal date");
    update.renewalDate = renewal;
  }
  const contactId = await contactRef(tenantId, data.contactId);
  if (contactId !== undefined) update.contactId = contactId;
  const o = await prisma.crmOpportunity.update({ where: { id: before.id }, data: update, include: oppInclude });
  const changes = [];
  if (o.stage !== before.stage) changes.push(`stage ${DEAL_STAGE_MAP[before.stage] ?? before.stage} → ${DEAL_STAGE_MAP[o.stage] ?? o.stage}`);
  if (o.value !== before.value) changes.push(`value ${fmtValue(before.value)} → ${fmtValue(o.value)}`);
  if (o.ownerId !== before.ownerId) changes.push("owner changed");
  if (o.contactId !== before.contactId) changes.push(o.contact ? `linked to ${o.contact.name}` : "contact removed");
  if (day(o.expectedCloseDate) !== day(before.expectedCloseDate)) changes.push(o.expectedCloseDate ? `expected to close ${day(o.expectedCloseDate)}` : "expected close date removed");
  if (day(o.renewalDate) !== day(before.renewalDate)) changes.push(o.renewalDate ? `renews ${day(o.renewalDate)}` : "renewal date removed");
  if (o.closeReason && o.closeReason !== before.closeReason) changes.push(`reason: ${o.closeReason}`);
  if (o.name !== before.name) changes.push("renamed");
  if (changes.length) await auditDeal(tenantId, actorId, o.id, "deal_updated", changes.join(", "));
  return dealShape(o);
};

export const deleteDeal = async (tenantId, id, actorId) => {
  const deal = await prisma.crmOpportunity.findFirst({ where: { id, tenantId } });
  if (!deal) throw notFound("Deal");
  await prisma.crmOpportunity.delete({ where: { id: deal.id } });
  await auditDeal(tenantId, actorId, deal.id, "deal_deleted", `${deal.name} (${fmtValue(deal.value)}) deleted`);
  return { deleted: true };
};

/** What happened to this deal, newest first: changes, tasks done, emails with its contact. */
export const getDealTimeline = async (tenantId, id) => {
  const o = await prisma.crmOpportunity.findFirst({ where: { id, tenantId } });
  if (!o) return [];
  const [changes, done, emails] = await Promise.all([
    prisma.auditLog.findMany({
      where: { tenantId, resourceId: o.id, resource: { in: ["deal", "opportunities"] }, action: { not: "deal_created" } },
      orderBy: { createdAt: "desc" }, take: 50, select: { action: true, detail: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
    }),
    prisma.crmTask.findMany({ where: { tenantId, opportunityId: o.id, status: "completed" }, orderBy: { updatedAt: "desc" }, take: 30, select: { title: true, updatedAt: true } }),
    o.contactId ? prisma.mailActivity.findMany({ where: { tenantId, contactId: o.contactId, occurredAt: { gte: o.createdAt } }, orderBy: { occurredAt: "desc" }, take: 30, select: { direction: true, subject: true, occurredAt: true } }) : [],
  ]);
  return [
    ...changes.map((c) => ({ type: "change", description: c.detail ? c.detail[0].toUpperCase() + c.detail.slice(1) : c.action.replace(/_/g, " "), author: `${c.user?.firstName ?? ""} ${c.user?.lastName ?? ""}`.trim() || null, timestamp: c.createdAt })),
    ...done.map((t) => ({ type: "task", description: `Done: ${t.title}`, timestamp: t.updatedAt })),
    ...emails.map((e) => ({ type: "email", description: `${e.direction === "outbound" ? "Email sent" : "Email received"}: ${e.subject}`, timestamp: e.occurredAt })),
    { type: "created", description: "Deal created", timestamp: o.createdAt },
  ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
};

export const getDealTasks = async (tenantId, dealId) => {
  // Only this deal's tasks (it used to return the tenant's first ten tasks).
  const rows = await prisma.crmTask.findMany({
    where: { tenantId, opportunityId: String(dealId) },
    include: { user: { select: { firstName: true, lastName: true } } },
    orderBy: { due_date: "asc" },
    take: 100,
  });
  return rows.map((t) => ({
    id: t.id, title: t.title, status: t.status, priority: t.priority,
    dueDate: t.due_date, assignee: t.user ? `${t.user.firstName} ${t.user.lastName}` : null,
  }));
};

export const createDealTask = async (tenantId, dealId, data, actorId = null) => {
  const deal = await prisma.crmOpportunity.findFirst({ where: { id: String(dealId), tenantId }, include: { contact: { select: { name: true } } } });
  if (!deal) throw notFound("Deal");
  const firstUser = await prisma.user.findFirst({ where: { tenantId } });
  const task = await prisma.crmTask.create({
    data: {
      title: data.title, task_type: data.task_type ?? "follow_up",
      status: "pending", priority: data.priority ?? "medium",
      due_date: data.dueDate ? new Date(data.dueDate) : null,
      relatedCustomerName: data.relatedCustomerName ?? deal.contact?.name ?? null,
      opportunityId: deal.id,
      tenantId, userId: data.userId ?? actorId ?? firstUser?.id ?? "",
    },
  });
  notifyTaskAssignee(tenantId, task, actorId);
  await auditDeal(tenantId, actorId, deal.id, "deal_task_created", `Task added: ${task.title}`);
  return task;
};

export const updateDealTask = async (tenantId, dealId, taskId, data) => {
  const update = {};
  if (data.title !== undefined) update.title = data.title;
  if (data.status !== undefined) update.status = data.status;
  if (data.priority !== undefined) update.priority = data.priority;
  if (data.dueDate !== undefined) update.due_date = data.dueDate ? new Date(data.dueDate) : null;
  const task = await prisma.crmTask.findFirst({ where: { id: String(taskId), tenantId, opportunityId: String(dealId) } });
  if (!task) throw notFound("Task");
  return prisma.crmTask.update({ where: { id: task.id }, data: update });
};

/** This deal's own history (it used to show the tenant's latest 20 audit entries of any kind). */
export const getDealAudit = async (tenantId, dealId) => {
  const logs = await prisma.auditLog.findMany({
    where: { tenantId, resourceId: String(dealId), resource: { in: ["deal", "opportunities"] } },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { user: { select: { firstName: true, lastName: true } } },
  });
  return logs.map((l) => ({
    id: l.id, action: l.action, resource: l.resource,
    detail: l.detail, createdAt: l.createdAt,
    actor: l.user ? `${l.user.firstName ?? ""} ${l.user.lastName ?? ""}`.trim() : null,
  }));
};

// ── Leads ─────────────────────────────────────────────────────────────────────
/** Deals still being worked as leads. Later stages are in the Pipeline. */
export const listLeads = async (tenantId, params = {}) => {
  const where = { tenantId, stage: params.stage ? toDbStage(params.stage) : { in: LEAD_STAGES } };
  const rows = await prisma.crmOpportunity.findMany({
    where, include: oppInclude,
    orderBy: { createdAt: "desc" },
  });
  const ctx = await scoringContext(tenantId, rows);
  return rows.map((o) => leadShape(o, ctx));
};

export const getLead = async (tenantId, id) => {
  const o = await prisma.crmOpportunity.findFirst({ where: { id, tenantId }, include: oppInclude });
  return o ? oneLead(tenantId, o) : null;
};

export const createLead = async (tenantId, data) => {
  const contactId = await contactRef(tenantId, data.contactId);
  const expectedCloseDate = dateField(data.expectedCloseDate, "Expected close date");
  const o = await prisma.crmOpportunity.create({
    data: {
      ...(contactId ? { contactId } : {}),
      ...(expectedCloseDate ? { expectedCloseDate } : {}),
      name: data.name ?? data.company ?? "New Lead",
      ...leadFields(data.stage ?? "New"),
      source: data.source ?? "Inbound",
      value: Number(data.value) || 0,
      probability: Number(data.probability) || 10,
      status: "active", tenantId,
      ...(data.ownerId ? { ownerId: data.ownerId } : {}),
    },
    include: oppInclude,
  });
  return oneLead(tenantId, o);
};

export const updateLead = async (tenantId, id, data, actorId = null) => {
  const { stage, ...rest } = data;
  if (stage === undefined) {
    await updateDeal(tenantId, id, rest, actorId);
  } else {
    const fields = leadFields(stage);
    // The label first, so the change is announced once with both in place.
    await updateDeal(tenantId, id, { ...rest, stage: fields.stage }, actorId);
    await prisma.crmOpportunity.update({ where: { id, tenantId }, data: { leadStatus: fields.leadStatus } });
  }
  return getLead(tenantId, id);
};

// Convert a lead into a pipeline opportunity: promote it out of the lead
// stages into "qualification" and notify the owner. Cross-module workflow:
// Leads inbox → Opportunities pipeline, with a bell notification.
export const convertLead = async (tenantId, id, actorId = null) => {
  const lead = await prisma.crmOpportunity.findFirst({ where: { id, tenantId }, include: oppInclude });
  if (!lead) { const e = new Error("Lead not found"); e.status = 404; throw e; }
  if (!["prospecting"].includes(lead.stage)) {
    const e = new Error("This lead is already in the pipeline."); e.status = 400; throw e;
  }
  const opp = await prisma.crmOpportunity.update({
    where: { id },
    data: { stage: "qualification", leadStatus: "Qualified", probability: Math.max(lead.probability ?? 0, 40) },
    include: oppInclude,
  });
  await auditDeal(tenantId, actorId, opp.id, "lead_converted", "Lead converted to an opportunity (Qualified)");
  if (opp.ownerId && opp.ownerId !== actorId) {
    notify({
      tenantId, userId: opp.ownerId, type: "task",
      title: "Lead converted to opportunity",
      body: `${opp.name} is now in your pipeline (Qualified).`,
      link: "/crm/opportunities",
    }).catch(() => {});
  }
  return { converted: true, opportunity: dealShape(opp) };
};

/** Recent changes to leads and deals, from the record of what people did. */
export const getLeadActivity = async (tenantId) => {
  const logs = await prisma.auditLog.findMany({
    where: { tenantId, resource: "deal" },
    orderBy: { createdAt: "desc" }, take: 50,
    include: { user: { select: { firstName: true, lastName: true } } },
  });
  const deals = await prisma.crmOpportunity.findMany({ where: { tenantId, id: { in: [...new Set(logs.map((l) => l.resourceId).filter(Boolean))] } }, select: { id: true, name: true } });
  const name = new Map(deals.map((d) => [d.id, d.name]));
  return logs.map((l) => ({
    id: l.id, type: "activity", action: l.action,
    description: `${name.get(l.resourceId) ?? "Deleted deal"}: ${l.detail ?? l.action.replace(/_/g, " ")}`,
    actor: l.user ? `${l.user.firstName} ${l.user.lastName}`.trim() : null,
    timestamp: l.createdAt,
  }));
};

// ── Tasks ─────────────────────────────────────────────────────────────────────
export const listTasks = async (tenantId, params = {}) => {
  const where = { tenantId };
  if (params.status) where.status = params.status;
  const rows = await prisma.crmTask.findMany({
    where,
    include: { user: { select: { firstName: true, lastName: true } }, opportunity: { select: { name: true } } },
    orderBy: { due_date: "asc" },
  });
  return rows.map((t) => ({
    id: t.id, title: t.title, status: t.status, priority: t.priority,
    dueDate: t.due_date, task_type: t.task_type,
    assignee: t.user ? `${t.user.firstName} ${t.user.lastName}` : null, assigneeId: t.userId,
    deal: t.opportunity?.name ?? null, dealId: t.opportunityId,
    createdAt: t.createdAt,
  }));
};

export const createTask = async (tenantId, data, actorId = null) => {
  // An unassigned task belongs to whoever created it. The old fallback was the
  // tenant's first user, which quietly handed every unassigned task to the
  // account owner rather than to the person who asked for it.
  const firstUser = data.userId || actorId
    ? null
    : await prisma.user.findFirst({ where: { tenantId } });
  const task = await prisma.crmTask.create({
    data: {
      title: data.title, task_type: data.task_type ?? "follow_up",
      status: data.status ?? "pending", priority: data.priority ?? "medium",
      due_date: data.dueDate ? new Date(data.dueDate) : null,
      relatedCustomerName: data.relatedCustomerName ?? null,
      // An explicit deal link only. The caller has already checked the id is
      // this tenant's; nothing here infers a deal from a customer's name.
      ...(data.opportunityId ? { opportunityId: data.opportunityId } : {}),
      tenantId, userId: data.userId ?? actorId ?? firstUser?.id ?? "",
    },
  });
  notifyTaskAssignee(tenantId, task, actorId);
  return task;
};

export const updateTask = async (tenantId, id, data, actorId = null) => {
  const before = await prisma.crmTask.findFirst({ where: { id, tenantId } });
  if (!before) throw notFound("Task");
  const update = {};
  if (data.title !== undefined) {
    update.title = String(data.title ?? "").trim().slice(0, 200);
    if (!update.title) throw new ValidationError("A title is required");
  }
  if (data.status !== undefined) update.status = data.status;
  if (data.priority !== undefined) update.priority = data.priority;
  if (data.task_type !== undefined) update.task_type = data.task_type;
  if (data.dueDate !== undefined) update.due_date = dateField(data.dueDate, "Due date");
  if (data.userId !== undefined) update.userId = await ownerRef(tenantId, data.userId);
  const task = await prisma.crmTask.update({ where: { id, tenantId }, data: update });
  if (update.userId && update.userId !== before.userId) notifyTaskAssignee(tenantId, task, actorId);
  return task;
};

export const deleteTask = async (tenantId, id) => {
  await prisma.crmTask.delete({ where: { id, tenantId } });
  return { deleted: true };
};

export const completeTask = async (tenantId, id) => {
  await prisma.crmTask.update({ where: { id }, data: { status: "completed" } });
  return { success: true };
};

// ── Forecast ──────────────────────────────────────────────────────────────────
// This calendar quarter, against the targets people set (crm.targets.service).
const fmtMaybe = (v) => (v == null ? null : fmtValue(v));

export const getForecastSummary = async (tenantId) => {
  const [{ q, rows }, t] = await Promise.all([quarterDeals(tenantId), targets(tenantId)]);
  const r = rollup(rows);
  return {
    period: q.label, target: t.team, won: r.won, committed: r.commit, bestCase: r.bestCase, pipeline: r.open,
    attainment: pctOf(r.won, t.team),
    targetFmt: fmtMaybe(t.team), wonFmt: fmtValue(r.won), committedFmt: fmtValue(r.commit),
    bestCaseFmt: fmtValue(r.bestCase), pipelineFmt: fmtValue(r.open),
  };
};

const REP_WHERE = (tenantId) => ({ tenantId, status: { not: "removed" } });

export const getForecastByRep = async (tenantId) => {
  const [{ rows }, t, users] = await Promise.all([
    quarterDeals(tenantId), targets(tenantId),
    prisma.user.findMany({ where: REP_WHERE(tenantId), select: { id: true, firstName: true, lastName: true } }),
  ]);
  return users.map((u) => {
    const mine = rows.filter((o) => o.ownerId === u.id);
    const r = rollup(mine);
    const quota = t.byUser[u.id] ?? null;
    return {
      id: u.id, name: `${u.firstName} ${u.lastName}`,
      quota, quotaFmt: fmtMaybe(quota), won: r.won, wonFmt: fmtValue(r.won),
      commit: r.commit, commitRaw: r.commit, commitFmt: fmtValue(r.commit),
      pipeline: r.open, pipelineRaw: r.open, pipelineFmt: fmtValue(r.open),
      attainment: pctOf(r.won, quota), deals: mine.length,
    };
  }).filter((r) => r.deals > 0 || r.quota);
};

export const getForecastCategories = async (tenantId) => {
  const { rows } = await quarterDeals(tenantId);
  const cats = { won: 0, commit: 0, bestCase: 0, pipeline: 0 };
  for (const o of rows) {
    const v = o.value ?? 0;
    if (o.status === "won") cats.won += v;
    else if (o.stage === "negotiation") cats.commit += v;
    else if (o.stage === "proposal") cats.bestCase += v;
    else cats.pipeline += v;
  }
  return Object.entries(cats).map(([name, value]) => ({ name, value, valueFmt: fmtValue(value) }));
};

// ── Pipeline ──────────────────────────────────────────────────────────────────
export const getPipelineSummary = async (tenantId) => {
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId },
    select: { stage: true, value: true, status: true, ownerId: true },
  });
  const open = opps.filter((o) => o.status === "active");

  const stageTotals = {};
  for (const o of opps) {
    if (!stageTotals[o.stage]) stageTotals[o.stage] = { count: 0, value: 0 };
    stageTotals[o.stage].count++;
    stageTotals[o.stage].value += o.value ?? 0;
  }

  const stageOrder = ["prospecting", "qualification", "proposal", "negotiation", "closed_won", "closed_lost"];
  const stages = stageOrder.map((s) => ({
    stage: DEAL_STAGE_MAP[s] ?? s,
    dbStage: s,
    count: stageTotals[s]?.count ?? 0,
    value: stageTotals[s]?.value ?? 0,
    valueFmt: fmtValue(stageTotals[s]?.value ?? 0),
  }));

  const totalValue = open.reduce((s, o) => s + (o.value ?? 0), 0);
  const wonRevenue = stageTotals["closed_won"]?.value ?? 0;

  return {
    stages,
    totalPipeline: totalValue,
    totalPipelineFmt: fmtValue(totalValue),
    wonRevenue,
    wonRevenueFmt: fmtValue(wonRevenue),
    activeReps: new Set(open.map((o) => o.ownerId).filter(Boolean)).size,
  };
};

export const getPipelineOwners = async (tenantId) => {
  const users = await prisma.user.findMany({
    where: { tenantId },
    select: { id: true, firstName: true, lastName: true },
  });

  const results = await Promise.all(
    users.map(async (u) => {
      const opps = await prisma.crmOpportunity.findMany({
        where: { tenantId, ownerId: u.id },
        select: { value: true, stage: true },
      });

      const open = opps.filter((o) => !["closed_won", "closed_lost"].includes(o.stage));
      const pipeline = open.reduce((s, o) => s + (o.value ?? 0), 0);
      const won = opps.filter((o) => o.stage === "closed_won");
      const closed = opps.filter((o) => ["closed_won", "closed_lost"].includes(o.stage));

      return {
        id: u.id, name: `${u.firstName} ${u.lastName}`,
        openDeals: opps.filter((o) => !["closed_won", "closed_lost"].includes(o.stage)).length,
        pipelineValue: pipeline, pipelineFmt: fmtValue(pipeline),
        avgDeal: open.length ? Math.round(pipeline / open.length) : 0,
        winRate: closed.length ? Math.round((won.length / closed.length) * 100) : 0,
      };
    })
  );

  return results.filter((r) => r.openDeals > 0 || r.pipelineValue > 0);
};

// ── AI ────────────────────────────────────────────────────────────────────────
// Strategy coaching enriched with LIVE pipeline numbers. When a live AI provider
// is configured (lib/ai.js) and the tenant is within its plan's monthly AI
// allowance, the answer is model-generated; otherwise it falls back to the
// deterministic advisory below (free). Data-lookup questions are delegated to
// the assistant module, which answers from tenant data without spending tokens.
export const aiChat = async (tenantId, body = {}, userId = null, { role = null, access = null } = {}) => {
  const message = typeof body?.message === "string" ? body.message : "";
  if (!message.trim()) { const e = new Error("Enter a message for ExecAI."); e.status = 400; throw e; }
  const msg = message.toLowerCase();

  if (/pipeline|forecast|revenue|quota|risk|churn|qualify/.test(msg)) {
    const [open, stalled, agg] = await Promise.all([
      prisma.crmOpportunity.count({ where: { tenantId, status: "active" } }),
      prisma.crmOpportunity.count({
        where: { tenantId, status: "active", updatedAt: { lt: new Date(Date.now() - 14 * 86400000) } },
      }),
      prisma.crmOpportunity.aggregate({ where: { tenantId, status: "active" }, _sum: { value: true } }),
    ]);
    const pipelineValue = fmtValue(agg._sum.value ?? 0);
    // Deterministic advisory answers double as the fallback when AI is off or
    // over quota — so this feature always works, at zero cost by default.
    const fallback = () => {
      if (/risk|churn/.test(msg)) {
        return `**Customer & Deal Risk**\n\nYou have **${stalled} of ${open}** open deals untouched for 14+ days — those are your churn candidates. Silent deals close at roughly half the rate.\n\nStart with the stalled ones in the Pipeline view and log a touch on each this week.`;
      }
      if (/qualify/.test(msg)) {
        return `**Lead Qualification (BANT)**\n\n• **Budget** — can they fund a purchase this quarter?\n• **Authority** — are you talking to the economic buyer?\n• **Need** — a clearly articulated business problem?\n• **Timeline** — urgency to act within 90 days?\n\nYou currently have **${open}** open opportunities worth **${pipelineValue}** to qualify against.`;
      }
      return `**Pipeline Health**\n\nOpen deals: **${open}** · Total value: **${pipelineValue}** · Stalled 14+ days: **${stalled}**.\n\nDeals that sit in Negotiation for more than two weeks close at a much lower rate — clear blockers on the stalled ones first.`;
    };
    // A compact, pre-computed context — never raw rows — keeps input tokens low.
    const reply = await assistText({
      tenantId,
      system: "You are ExecAI, a concise CRM sales advisor. Use the metrics provided. Answer in <120 words of markdown. Never invent numbers beyond those given.",
      user: `Metrics — open deals: ${open}, stalled 14+ days: ${stalled}, open pipeline value: ${pipelineValue}.\n\nRep asked: "${message}"`,
      fallback,
    });
    return { reply };
  }

  // Data questions ("how many contacts…", "show my tasks…") → assistant.
  const { chat } = await import("../assistant/assistant.service.js");
  // chat takes one object (it used to be called positionally, so the message
  // never arrived and every non-pipeline question came back "Enter a message").
  const res = await chat({ userId, tenantId, role, access, message });
  return { reply: res?.reply ?? "I can help with pipeline analysis, deal risk, lead qualification and forecasting — or ask me about your contacts, tasks and opportunities." };
};

// Deal insights summary composed from the live pipeline (shown on the
// ExecAI → Deal Insights page).
export const aiSummaries = async (tenantId) => {
  const [open, stalled, top, winRateData] = await Promise.all([
    prisma.crmOpportunity.count({ where: { tenantId, status: "active" } }),
    prisma.crmOpportunity.count({
      where: { tenantId, status: "active", updatedAt: { lt: new Date(Date.now() - 14 * 86400000) } },
    }),
    prisma.crmOpportunity.findFirst({ where: { tenantId, status: "active" }, orderBy: { value: "desc" } }),
    Promise.all([
      prisma.crmOpportunity.count({ where: { tenantId, status: "won" } }),
      prisma.crmOpportunity.count({ where: { tenantId, status: "lost" } }),
    ]),
  ]);
  const [won, lost] = winRateData;
  const winRate = won + lost ? Math.round((won / (won + lost)) * 100) : null;
  if (open === 0) return { summary: null };
  const parts = [`${open} open deal${open === 1 ? "" : "s"} in play`];
  if (top) parts.push(`largest is ${top.name} at ${fmtValue(top.value)}`);
  if (stalled > 0) parts.push(`${stalled} stalled 14+ days and need a touch`);
  if (winRate != null) parts.push(`historical win rate ${winRate}%`);
  return { summary: parts.join(" · ") + ".", generatedAt: new Date().toISOString() };
};

// Actions from the AI panel are recorded on the audit trail, not faked.
export const aiAction = async (tenantId, body = {}, userId = null) => {
  if (userId) {
    await prisma.auditLog.create({
      data: { userId, tenantId, action: "ai_action", resource: "crm", detail: String(body?.action ?? "ai action").slice(0, 200) },
    }).catch(() => {});
  }
  return { result: "Action logged to the audit trail." };
};

// ── Accounts ──────────────────────────────────────────────────────────────────
export const listAccounts = async (tenantId, params = {}) => {
  const contacts = await prisma.contact.findMany({ where: { tenantId } });
  // Deals belong to an account only when linked to it (contactId). Matching
  // deal names against the contact's first name attached unrelated deals.
  const linked = await prisma.crmOpportunity.findMany({
    where: { tenantId, contactId: { in: contacts.map((c) => c.id) } },
    select: { value: true, stage: true, contactId: true },
  });
  const byContact = new Map();
  for (const o of linked) (byContact.get(o.contactId) ?? byContact.set(o.contactId, []).get(o.contactId)).push(o);

  const enriched = await Promise.all(
    contacts.map(async (c) => {
      const opps = byContact.get(c.id) ?? [];
      const revenue = opps.filter((o) => o.stage === "closed_won").reduce((s, o) => s + (o.value ?? 0), 0);
      const openDeals = opps.filter((o) => !["closed_won", "closed_lost"].includes(o.stage)).length;

      return {
        id: c.id, name: c.name, email: c.email, company: c.company, phone: c.phone, jobTitle: c.jobTitle,
        revenue, revenueFmt: fmtValue(revenue),
        openDeals, totalDeals: opps.length,
        health: openDeals > 0 ? "active" : "inactive",
        createdAt: c.createdAt,
      };
    })
  );

  return enriched;
};

export const getAccount = async (tenantId, id) => {
  const c = await prisma.contact.findFirst({ where: { id, tenantId } });
  if (!c) return null;
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId, contactId: c.id },
    include: oppInclude,
  });
  const revenue = opps.filter((o) => o.stage === "closed_won").reduce((s, o) => s + (o.value ?? 0), 0);
  return { ...c, revenue, revenueFmt: fmtValue(revenue), deals: opps.map(dealShape) };
};

export const getAccountDeals = async (tenantId, accountId) => {
  const c = await prisma.contact.findFirst({ where: { id: accountId, tenantId } });
  if (!c) return [];
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId, contactId: c.id },
    include: oppInclude,
    orderBy: { createdAt: "desc" },
  });
  return opps.map(dealShape);
};

/**
 * What actually happened with an account, newest first: notes people added,
 * emails and meetings logged from connected mailboxes and calendars, and when
 * the account was created. (This used to return a fixed "Last contacted via
 * email" line stamped with the current time.)
 */
export const getAccountTimeline = async (tenantId, accountId) => {
  const c = await prisma.contact.findFirst({ where: { id: accountId, tenantId } });
  if (!c) return [];
  const [notes, emails, meetings] = await Promise.all([
    prisma.auditLog.findMany({
      where: { tenantId, action: "note", resource: "account", resourceId: accountId },
      orderBy: { createdAt: "desc" }, take: 50,
      select: { id: true, detail: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
    }),
    prisma.mailActivity.findMany({
      where: { tenantId, contactId: accountId },
      orderBy: { occurredAt: "desc" }, take: 50,
      select: { id: true, direction: true, subject: true, snippet: true, occurredAt: true, fromEmail: true },
    }),
    prisma.crmFollowUp.findMany({
      where: { tenantId, contactId: accountId },
      orderBy: { scheduled_date: "desc" }, take: 50,
      select: { id: true, notes: true, status: true, scheduled_date: true },
    }),
  ]);
  const who = (u) => (u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : null);
  return [
    ...notes.map((n) => ({ id: n.id, type: "note", description: n.detail, author: who(n.user), timestamp: n.createdAt })),
    ...emails.map((e) => ({
      id: e.id, type: "email", direction: e.direction,
      description: `${e.direction === "outbound" ? "Email sent" : "Email received"}: ${e.subject}`,
      detail: e.snippet, timestamp: e.occurredAt,
    })),
    ...meetings.map((m) => ({ id: m.id, type: "meeting", description: `Meeting (${m.status}): ${m.notes ?? "untitled"}`, timestamp: m.scheduled_date })),
    { id: `created-${c.id}`, type: "created", description: `Account ${c.name} created`, timestamp: c.createdAt },
  ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
};

export const addAccountNote = async (tenantId, accountId, data, actorId = null) => {
  // A note is attributed to its author. It used to be written as the tenant's
  // first user whoever typed it, which made the account trail say the wrong
  // person said it. The first-user fallback survives only for callers that
  // genuinely have no actor.
  const authorId = actorId ?? (await prisma.user.findFirst({ where: { tenantId } }))?.id;
  if (!authorId) return { id: accountId, note: data.note ?? "" };
  return prisma.auditLog.create({
    data: {
      action: "note", resource: "account", resourceId: accountId,
      detail: data.note ?? data.content ?? "",
      tenantId, userId: authorId,
    },
  });
};

// ── Resolutions ───────────────────────────────────────────────────────────────
// Three votes the same way decide it, or everyone's in a smaller organization.
const quorumOf = async (tenantId) => Math.max(1, Math.min(3, await prisma.user.count({ where: { tenantId, isActive: true, status: "active" } })));

export const listResolutions = async (tenantId, userId = null) => {
  const [rows, quorum] = await Promise.all([
    prisma.crmResolution.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, include: { ballots: { where: { userId: userId ?? "" }, select: { choice: true } } } }),
    quorumOf(tenantId),
  ]);
  return rows.map(({ ballots, ...r }) => ({ ...r, myVote: ballots[0]?.choice ?? null, quorum }));
};

export const createResolution = async (tenantId, data, userId) => {
  const title = String(data.title ?? "").trim().slice(0, 200);
  if (!title) throw new ValidationError("A title is required");
  return prisma.crmResolution.create({
    data: {
      tenantId, title, createdById: userId,
      description: String(data.description ?? "").trim().slice(0, 2000) || null,
      category: String(data.category || "Governance").slice(0, 60),
    },
  });
};

export const deleteResolution = async (tenantId, id, user) => {
  const r = await prisma.crmResolution.findFirst({ where: { id, tenantId } });
  if (!r) throw notFound("Resolution");
  if (r.createdById !== user.userId && !["enterprise_admin", "system_admin"].includes(user.role)) throw Object.assign(new Error("Only the person who proposed it or an administrator can delete it."), { status: 403 });
  await prisma.crmResolution.delete({ where: { id: r.id } });
  return { deleted: true };
};

export const voteResolution = async (tenantId, id, userId, choice = "for") => {
  const vote = choice === "against" || choice === "down" ? "against" : "for";
  const resolution = await prisma.crmResolution.findFirst({ where: { id, tenantId } });
  if (!resolution) throw notFound("Resolution");
  if (resolution.status !== "under_review") throw new ConflictError("Voting on this resolution has finished.");
  try {
    await prisma.crmResolutionVote.create({ data: { resolutionId: id, userId, choice: vote } });
  } catch (err) {
    if (err.code === "P2002") throw new ConflictError("You already voted on this resolution.");
    throw err;
  }
  const updated = await prisma.crmResolution.update({ where: { id }, data: vote === "for" ? { votes: { increment: 1 } } : { votesAgainst: { increment: 1 } } });
  const quorum = await quorumOf(tenantId);
  const status = updated.votes >= quorum ? "approved" : updated.votesAgainst >= quorum ? "rejected" : null;
  return status && updated.status === "under_review" ? prisma.crmResolution.update({ where: { id }, data: { status } }) : updated;
};

// ── Analytics ─────────────────────────────────────────────────────────────────
/** Average days from created to closed, for deals that closed. */
const avgCycleDays = (closed) => {
  const done = closed.filter((o) => o.closedAt);
  return done.length ? Math.round(done.reduce((s, o) => s + Math.max(0, o.closedAt - o.createdAt) / 86400000, 0) / done.length) : null;
};

export const getCrmAnalyticsSummary = async (tenantId) => {
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId },
    select: { stage: true, value: true, status: true, createdAt: true, closedAt: true },
  });

  const total = opps.length;
  const won = opps.filter((o) => o.stage === "closed_won");
  const closed = opps.filter((o) => ["closed_won", "closed_lost"].includes(o.stage));
  const pipeline = opps.filter((o) => o.status === "active").reduce((s, o) => s + (o.value ?? 0), 0);

  const winRate = closed.length ? Math.round((won.length / closed.length) * 100) : 0;
  const cycleDays = avgCycleDays(closed);
  const avgDeal = won.length
    ? Math.round(won.reduce((s, o) => s + (o.value ?? 0), 0) / won.length)
    : 0;

  return {
    winRate: `${winRate}%`, avgSalesCycle: cycleDays == null ? "—" : `${cycleDays}d`,
    pipelineVelocity: fmtValue(pipeline), conversionRate: `${winRate}%`,
    avgDealSize: avgDeal, avgDealSizeFmt: fmtValue(avgDeal),
    totalOpps: total, pipelineValue: pipeline,
  };
};

export const getCrmAnalyticsFunnel = async (tenantId) => {
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId },
    select: { stage: true, value: true },
  });

  // A funnel counts deals that *reached* each stage: one now in Negotiation has
  // been through Prospecting, Qualification and Proposal. Conversion is
  // reached(stage) ÷ reached(previous stage), so it can never exceed 100%.
  // (It used to divide the number of deals *sitting* in each stage, which
  // showed e.g. 100% for one deal in Prospecting and one in Qualified.)
  // Lost deals have no stage history, so they count as having entered only.
  const stages = ["prospecting", "qualification", "proposal", "negotiation", "closed_won"];
  const rank = (stage) => (stage === "closed_lost" ? 0 : stages.indexOf(stage));
  const reached = stages.map((_, i) => opps.filter((o) => rank(o.stage) >= i).length);
  return stages.map((s, i) => {
    const group = opps.filter((o) => o.stage === s || (i === 0 && o.stage === "closed_lost"));
    return {
      stage: DEAL_STAGE_MAP[s] ?? s,
      count: opps.filter((o) => o.stage === s).length, // currently in this stage
      reached: reached[i],
      conversion: i === 0 ? null : reached[i - 1] ? Math.round((reached[i] / reached[i - 1]) * 100) : null,
      value: group.filter((o) => o.stage === s).reduce((sum, o) => sum + (o.value ?? 0), 0),
    };
  });
};

export const getCrmAnalyticsVelocity = async (tenantId) => {
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId, stage: "closed_won" },
    select: { value: true, createdAt: true, closedAt: true },
  });

  const avgDealSize = opps.length
    ? Math.round(opps.reduce((s, o) => s + (o.value ?? 0), 0) / opps.length)
    : 0;
  const avgCycle = avgCycleDays(opps) ?? 0;
  const allOpps = await prisma.crmOpportunity.findMany({
    where: { tenantId },
    select: { stage: true },
  });
  const closed = allOpps.filter((o) => ["closed_won", "closed_lost"].includes(o.stage));
  const winRate = closed.length ? Math.round((opps.length / closed.length) * 100) : 0;

  return { avgDealSize, avgDealSizeFmt: fmtValue(avgDealSize), avgCycleDays: avgCycle, winRate };
};

export const getCrmAnalyticsWinLoss = async (tenantId) => {
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId },
    select: { stage: true, value: true, closeReason: true },
  });

  const won = opps.filter((o) => o.stage === "closed_won");
  const lost = opps.filter((o) => o.stage === "closed_lost");

  const why = new Map();
  for (const o of lost) if (o.closeReason) why.set(o.closeReason, (why.get(o.closeReason) ?? 0) + 1);

  return {
    won: won.length, wonValue: won.reduce((s, o) => s + (o.value ?? 0), 0),
    lost: lost.length, lostValue: lost.reduce((s, o) => s + (o.value ?? 0), 0),
    reasons: [...why].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
  };
};

// ── Opportunities ─────────────────────────────────────────────────────────────
export const getOpportunitiesSummary = async (tenantId) => {
  const [open, won] = await Promise.all([
    prisma.crmOpportunity.aggregate({ where: { tenantId, status: "active" }, _sum: { value: true }, _count: { _all: true } }),
    prisma.crmOpportunity.count({ where: { tenantId, status: "won" } }),
  ]);
  const value = open._sum.value ?? 0;
  return { total: open._count._all, value, valueFmt: fmtValue(value), won };
};

export const listOpportunities = async (tenantId, params = {}) => {
  const where = { tenantId };
  if (params.stage) where.stage = toDbStage(params.stage);
  const rows = await prisma.crmOpportunity.findMany({
    where, include: oppInclude,
    orderBy: { createdAt: "desc" },
  });
  return rows.map(oppShape);
};

export const createOpportunity = async (tenantId, data) => {
  if (!String(data.name ?? "").trim()) throw new ValidationError("A name is required");
  const contactId = await contactRef(tenantId, data.contactId);
  const expectedCloseDate = dateField(data.expectedCloseDate, "Expected close date");
  const o = await prisma.crmOpportunity.create({
    data: {
      ...(contactId ? { contactId } : {}),
      name: data.name,
      stage: toDbStage(data.stage ?? "Prospecting"),
      value: Number(data.value) || 0,
      probability: Number(data.probability) || 10,
      tenantId, ...(expectedCloseDate ? { expectedCloseDate } : {}),
      ...(data.ownerId ? { ownerId: data.ownerId } : {}),
    },
    include: oppInclude,
  });
  return oppShape(o);
};

// ── Renewals ──────────────────────────────────────────────────────────────────
// The date set on the won deal, or a year after it closed until someone sets one.
const renewalOf = (o) => {
  if (o.renewalDate) return new Date(o.renewalDate);
  const d = new Date(o.closedAt ?? o.updatedAt);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d;
};
const daysUntil = (d) => Math.ceil((d.getTime() - Date.now()) / 86400000);

export const listRenewals = async (tenantId) => {
  const opps = await prisma.crmOpportunity.findMany({ where: { tenantId, status: "won" }, include: oppInclude });
  return opps.map((o) => {
    const date = renewalOf(o);
    const daysLeft = daysUntil(date);
    return {
      id: o.id, name: o.name,
      account: o.contact?.name ?? extractAccount(o.name),
      owner: o.owner ? `${o.owner.firstName} ${o.owner.lastName}` : null,
      rawArr: o.value ?? 0, arrFmt: fmtValue(o.value),
      renewalDate: day(date), assumed: !o.renewalDate,
      daysLeft, health: daysLeft > 60 ? "green" : daysLeft > 30 ? "yellow" : "red",
      status: daysLeft > 0 ? "upcoming" : "overdue",
    };
  }).sort((a, b) => a.daysLeft - b.daysLeft);
};

export const getRenewalsSummary = async (tenantId) => {
  const opps = await prisma.crmOpportunity.findMany({
    where: { tenantId, status: "won" },
    select: { value: true, updatedAt: true, closedAt: true, renewalDate: true },
  });
  const totalArr = opps.reduce((s, o) => s + (o.value ?? 0), 0);
  return { total: opps.length, totalArr, totalArrFmt: fmtValue(totalArr), atRisk: opps.filter((o) => daysUntil(renewalOf(o)) < 30).length };
};

// ── Cases ─────────────────────────────────────────────────────────────────────
/**
 * "Cases" is the CRM's window onto the **same tickets** the helpdesk queue works.
 * One table, two audiences: a salesperson looking at an account's open problems,
 * and a support agent working the queue.
 *
 * It used to be a second implementation over that table, and the divergence did
 * real damage:
 *
 *   • the case description was populated from the *customer's name*;
 *   • adding a note returned a note object and **saved nothing** — the UI said
 *     "note added" and it was gone on refresh;
 *   • resolving a case set `status` without `resolvedAt`, so the helpdesk's
 *     resolution times were blank and the "rate only after resolution" rule
 *     silently refused ratings for tickets that were, in fact, resolved.
 *
 * So it delegates now. Every write goes through the helpdesk service, which owns
 * the status machine, the timeline, the first-response clock and the customer
 * notifications. The only thing this file does is rename fields for the CRM UI.
 */
const caseView = (t) => ({
  id: t.id,
  title: t.subject,
  description: t.description,
  ticketNumber: t.ticketNumber,
  category: t.category,
  status: t.status,
  priority: t.priority,
  slaStatus: t.slaStatus,
  customerName: t.customerName,
  contactEmail: t.contactEmail,
  contactId: t.contactId,
  assigneeName: t.assigneeName,
  source: t.source,
  // The two flags the CRM UI reads. Derived from the ticket rather than
  // hardcoded to false, which is what they were.
  locked: t.slaStatus === "breached",
  approved: ["resolved", "closed"].includes(t.status),
  resolvedAt: t.resolvedAt,
  firstResponseAt: t.firstResponseAt,
  messageCount: t.messageCount,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

const helpdesk = () => import("../helpdesk/tickets.service.js");

export const listCases = async (tenantId, params = {}) => {
  const { listTickets } = await helpdesk();
  const rows = await listTickets({
    status: params.status, priority: params.priority,
    search: params.search, limit: params.limit,
  });
  return rows.map(caseView);
};

export const getCase = async (tenantId, id) => {
  const { getTicket } = await helpdesk();
  const t = await getTicket(id).catch(() => null);
  if (!t) return null;
  return {
    ...caseView(t),
    // Real notes, from the one thread. Internal notes are the case notes; the
    // public replies are the conversation with the customer.
    notes: (t.messages ?? []).map((m) => ({
      id: m.id, note: m.body, author: m.authorName,
      internal: m.visibility === "internal",
      createdAt: m.createdAt,
    })),
  };
};

export const updateCase = async (tenantId, id, data, user) => {
  const { updateTicket } = await helpdesk();
  // Accept both the CRM field names and the helpdesk ones.
  const t = await updateTicket(user ?? { userId: null }, id, {
    subject: data.subject ?? data.title,
    status: data.status,
    priority: data.priority,
    slaStatus: data.slaStatus ?? data.sla_status,
    category: data.category,
    assigneeId: data.assigneeId,
  });
  return caseView(t);
};

export const addCaseNote = async (tenantId, id, data, user) => {
  const body = String(data.note ?? data.content ?? "").trim();
  if (!body) throw new Error("A note needs some text");
  const { addMessage } = await helpdesk();
  // A case note is an internal note on the ticket thread: the support agent sees
  // it in the same conversation, and the customer never does.
  const t = await addMessage(user ?? { userId: null }, id, { body, visibility: "internal" });
  const last = (t.messages ?? []).find((m) => m.body === body) ?? null;
  return { id: last?.id ?? id, note: body, createdAt: last?.createdAt ?? new Date().toISOString() };
};

export const approveCase = async (tenantId, id, user) => {
  const { updateTicket } = await helpdesk();
  // Goes through the status machine, so resolvedAt is stamped, the change is
  // recorded on the timeline and the customer is told — exactly as it would be
  // if the same person had done it from the helpdesk queue.
  const t = await updateTicket(user ?? { userId: null }, id, { status: "resolved" });
  return { success: true, case: caseView(t) };
};

export const lockCase = async (tenantId, id, user) => {
  const { updateTicket } = await helpdesk();
  const t = await updateTicket(user ?? { userId: null }, id, { slaStatus: "breached" });
  return { success: true, case: caseView(t) };
};

export const unlockCase = async (tenantId, id, user) => {
  const { updateTicket } = await helpdesk();
  const t = await updateTicket(user ?? { userId: null }, id, { slaStatus: "on_track" });
  return { success: true, case: caseView(t) };
};

// ── Partners: contacts marked as one ──────────────────────────────────────────
export const listPartners = async (tenantId) => {
  const rows = await prisma.contact.findMany({
    where: { tenantId, partnerType: { not: null } }, orderBy: { name: "asc" },
    include: { opportunities: { select: { value: true, status: true } } },
  });
  return rows.map(({ opportunities: deals, ...c }) => ({
    id: c.id, name: c.name, email: c.email, company: c.company, phone: c.phone, jobTitle: c.jobTitle,
    type: c.partnerType, tier: c.partnerTier,
    revenue: deals.filter((d) => d.status === "won").reduce((s, d) => s + (d.value ?? 0), 0),
    openDeals: deals.filter((d) => d.status === "active").length,
    status: deals.some((d) => d.status === "active") ? "active" : "idle",
  }));
};

export const getPartner = async (tenantId, id) => (await listPartners(tenantId)).find((p) => p.id === id) ?? null;

// ── Meetings (CrmFollowUp) ────────────────────────────────────────────────────
export const listMeetings = async (tenantId, params = {}) => {
  const where = { tenantId, follow_up_type: "meeting" };
  const rows = await prisma.crmFollowUp.findMany({
    where,
    include: { user: { select: { firstName: true, lastName: true } } },
    orderBy: { scheduled_date: "asc" },
    take: 50,
  });
  return rows.map((m) => ({
    id: m.id, title: m.notes ?? "Meeting", notes: m.notes,
    scheduledAt: m.scheduled_date, status: m.status,
    owner: m.user ? `${m.user.firstName} ${m.user.lastName}` : null,
    ownerId: m.userId,
    type: m.follow_up_type,
    meetingUrl: m.meetingUrl ?? null,
    meetingProvider: m.meetingProvider ?? null,
  }));
};

export const updateMeeting = async (tenantId, id, data) => {
  const m = await prisma.crmFollowUp.findFirst({ where: { id, tenantId, follow_up_type: "meeting" } });
  if (!m) throw notFound("Meeting");
  const update = {};
  if (data.title !== undefined) {
    update.notes = String(data.title ?? "").trim().slice(0, 300);
    if (!update.notes) throw new ValidationError("A title is required");
  }
  if (data.scheduledAt !== undefined) {
    update.scheduled_date = dateField(data.scheduledAt, "Date");
    if (!update.scheduled_date) throw new ValidationError("A date is required");
  }
  if (data.status !== undefined) {
    if (!["scheduled", "completed", "cancelled"].includes(data.status)) throw new ValidationError("Unknown meeting status");
    update.status = data.status;
  }
  await prisma.crmFollowUp.update({ where: { id: m.id }, data: update });
  return { id: m.id, updated: true };
};

export const createMeeting = async (tenantId, data, actorId = null) => {
  // Same rule as tasks: an unassigned meeting is the organiser's, not the
  // tenant's first user's.
  const firstUser = data.userId || actorId
    ? null
    : await prisma.user.findFirst({ where: { tenantId } });
  return prisma.crmFollowUp.create({
    data: {
      customer_name: data.customer_name ?? data.title ?? "Meeting",
      notes: data.notes ?? data.title ?? "",
      follow_up_type: "meeting", status: "scheduled",
      scheduled_date: data.scheduledAt ? new Date(data.scheduledAt) : new Date(),
      tenantId, userId: data.userId ?? actorId ?? firstUser?.id ?? "",
    },
  });
};

// ── Reps ──────────────────────────────────────────────────────────────────────
export const listReps = async (tenantId) => {
  const [users, opps, t, { rows }] = await Promise.all([
    prisma.user.findMany({ where: REP_WHERE(tenantId), select: { id: true, firstName: true, lastName: true, email: true, department: true } }),
    prisma.crmOpportunity.findMany({ where: { tenantId }, select: { value: true, status: true, ownerId: true } }),
    targets(tenantId), quarterDeals(tenantId),
  ]);
  return users.map((u) => {
    const mine = opps.filter((o) => o.ownerId === u.id);
    const open = mine.filter((o) => o.status === "active");
    const won = mine.filter((o) => o.status === "won").length;
    const closed = mine.length - open.length;
    const quarterWon = rollup(rows.filter((o) => o.ownerId === u.id)).won;
    const pipeline = open.reduce((s, o) => s + (o.value ?? 0), 0);
    const quota = t.byUser[u.id] ?? null;
    return {
      id: u.id, name: `${u.firstName} ${u.lastName}`, email: u.email, department: u.department ?? "—",
      openDeals: open.length, pipeline, pipelineFmt: fmtValue(pipeline),
      won: quarterWon, wonFmt: fmtValue(quarterWon),
      quota, quotaFmt: fmtMaybe(quota), attainment: pctOf(quarterWon, quota),
      winRate: closed ? Math.round((won / closed) * 100) : null,
    };
  });
};

export const getRepsSummary = async (tenantId) => {
  const [total, f, t] = await Promise.all([prisma.user.count({ where: REP_WHERE(tenantId) }), getForecastSummary(tenantId), targets(tenantId)]);
  return {
    total, period: f.period, quota: f.target, quotaFmt: f.targetFmt, teamSet: t.teamSet,
    won: f.won, wonFmt: f.wonFmt, committed: f.committed, committedFmt: f.committedFmt, attainment: f.attainment,
  };
};

// ── Integrations (no backing table → empty until connected) ───────────────────
// Backed by the real outbound connections in Account → Integrations.
export const listIntegrations = async (tenantId) => {
  const rows = await prisma.integrationConnection.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return rows.map((c) => ({
    id: c.id, name: c.name, kind: c.kind, status: c.status,
    lastUsedAt: c.lastUsedAt, lastStatus: c.lastStatus ?? null,
  }));
};

// Recent integration + email activity, newest first.
export const getIntegrationsTimeline = async (tenantId, params = {}) => {
  const take = Math.min(Number(params.limit) || 20, 50);
  const [emails, conns] = await Promise.all([
    prisma.emailLog.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take }),
    prisma.integrationConnection.findMany({ where: { tenantId, lastUsedAt: { not: null } }, orderBy: { lastUsedAt: "desc" }, take }),
  ]);
  return [
    ...emails.map((e) => ({ id: `em-${e.id}`, type: "email", description: `${e.status === "sent" ? "Sent" : "Logged"} “${e.subject}” to ${e.to}`, timestamp: e.createdAt })),
    ...conns.map((c) => ({ id: `cn-${c.id}`, type: c.kind, description: `${c.name} last used (${c.lastStatus ?? "ok"})`, timestamp: c.lastUsedAt })),
  ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, take);
};

// Where leads come from, grouped over the real source column.
export const getLeadSources = async (tenantId) => {
  const groups = await prisma.crmOpportunity.groupBy({ by: ["source"], where: { tenantId }, _count: { _all: true } });
  return groups
    .map((g) => ({ source: g.source ?? "Inbound", count: g._count._all }))
    .sort((a, b) => b.count - a.count);
};

export const getSyncHealth = async (tenantId) => {
  const [total, active] = await Promise.all([
    prisma.integrationConnection.count({ where: { tenantId } }),
    prisma.integrationConnection.count({ where: { tenantId, status: "active" } }),
  ]);
  return {
    status: total === 0 ? "none" : active === total ? "healthy" : "degraded",
    connected: active, total, lastCheck: new Date().toISOString(),
  };
};

export const syncIntegrations = async (tenantId) => {
  const total = await prisma.integrationConnection.count({ where: { tenantId } });
  return {
    synced: true, syncedAt: new Date().toISOString(),
    message: total === 0 ? "No integrations connected — add one in Account → Integrations." : `${total} connection${total === 1 ? "" : "s"} checked.`,
  };
};

// ── Database ──────────────────────────────────────────────────────────────────
export const getDatabaseRecords = async (tenantId, params = {}) => {
  const [opps, tasks, tickets, contacts, followups] = await Promise.all([
    prisma.crmOpportunity.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.crmTask.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.crmTicket.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.contact.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.crmFollowUp.findMany({ where: { tenantId }, orderBy: { scheduled_date: "desc" }, take: 10 }),
  ]);

  const all = [
    ...opps.map((o) => ({ ...o, _type: "opportunity", _sortDate: o.createdAt })),
    ...tasks.map((t) => ({ ...t, _type: "task", _sortDate: t.createdAt })),
    ...tickets.map((t) => ({ ...t, _type: "ticket", _sortDate: t.createdAt })),
    ...contacts.map((c) => ({ ...c, _type: "contact", _sortDate: c.createdAt })),
    ...followups.map((f) => ({ ...f, _type: "followup", _sortDate: f.scheduled_date })),
  ].sort((a, b) => new Date(b._sortDate) - new Date(a._sortDate));

  return all;
};

export const getDatabaseUsage = async (tenantId) => {
  const [opps, tasks, tickets, contacts, followups, auditLogs] = await Promise.all([
    prisma.crmOpportunity.count({ where: { tenantId } }),
    prisma.crmTask.count({ where: { tenantId } }),
    prisma.crmTicket.count({ where: { tenantId } }),
    prisma.contact.count({ where: { tenantId } }),
    prisma.crmFollowUp.count({ where: { tenantId } }),
    prisma.auditLog.count({ where: { tenantId } }),
  ]);

  const total = opps + tasks + tickets + contacts + followups + auditLogs;
  const storageMB = (total * 0.004).toFixed(1);

  return {
    total, storage: `${storageMB} MB`,
    breakdown: { opportunities: opps, tasks, tickets, contacts, followups, auditLogs },
  };
};

export const getDatabaseAudit = async (tenantId, params = {}) => {
  const rows = await prisma.auditLog.findMany({
    where: { tenantId },
    include: { user: { select: { firstName: true, lastName: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: Number(params.limit) || 50,
  });
  return rows.map((l) => ({
    id: l.id, action: l.action, resource: l.resource, resourceId: l.resourceId,
    detail: l.detail,
    user: l.user ? `${l.user.firstName} ${l.user.lastName}` : null,
    email: l.user?.email ?? null,
    createdAt: l.createdAt,
  }));
};

// ── Teams ─────────────────────────────────────────────────────────────────────
export const listTeams = async (tenantId) => {
  const users = await prisma.user.findMany({
    where: { tenantId },
    select: { id: true, firstName: true, lastName: true, email: true, department: true },
  });

  const byDept = {};
  for (const u of users) {
    const dept = u.department ?? "General";
    if (!byDept[dept]) byDept[dept] = { name: dept, members: [] };
    byDept[dept].members.push({ id: u.id, name: `${u.firstName} ${u.lastName}`, email: u.email });
  }

  return Object.values(byDept).map((t, i) => ({
    id: `team-${i}`, name: t.name, members: t.members, size: t.members.length,
  }));
};
