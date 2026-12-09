/**
 * The ExecAI Action Registry: every operation ExecAI can carry out, and the
 * operations it must refuse, in one place.
 *
 * Each action declares:
 *
 *   section / solution  the module and plan entitlement it belongs to. Same gate
 *                       as the read views and as `requireModule` on the HTTP
 *                       routes: no plan, no department access, no action.
 *   permission          the role permission a NON-admin needs. Admins pass.
 *                       `null` means self-service (see below).
 *   elevated            for self-service actions, the permission needed to act on
 *                       someone ELSE's work.
 *   adminOnly           only enterprise administrators may run it at all.
 *   input               the only fields accepted. Anything else is refused, not
 *                       ignored. Fields marked required are what the backend
 *                       genuinely needs; nothing else is asked for.
 *   authorize           resource-level checks, run before any approval is
 *                       requested and again just before execution: the target
 *                       exists in this tenant, belongs to the caller (or the
 *                       caller holds `elevated`), and is in a state the action
 *                       may change. Throws `deny(DECISION, message)`.
 *   risk                1 low · 2 moderate · 3 high · 4 critical. Fixed here,
 *                       never taken from the model.
 *   riskFor             may RAISE the risk from the validated input and the
 *                       resolved target (bulk size, privileged role). Never lowers.
 *   consequences        plain-language effect, shown on approval requests.
 *   run                 calls the module's own service — no raw ORM writes, so
 *                       validation and side effects (notifications) still apply.
 *   model / verify      how success is confirmed against the database after
 *                       `run` returns. Nothing is reported done until verified.
 *   external            the action hands work to an outside provider; success
 *                       means "submitted", not "delivered".
 *
 * Permissions and approvals are separate questions and live in separate code:
 * the registry says what an action needs; execai/permissions.js answers "may
 * this person do it?"; execai/approvalPolicy.js answers "does this particular
 * operation also need someone else to sign it off?".
 */
import prisma from "../../config/database.js";
import * as crm from "../crm/crm.service.js";
import * as marketing from "../marketing/marketing.service.js";
import * as emailCampaigns from "../marketing/email/email.service.js";
import * as network from "../network/network.service.js";
import * as services from "../services/services.service.js";
import { inviteMember, changeMemberRole } from "../users/users.service.js";
import { hasSolutionAccess } from "./assistant.solutions.js";

const err = (message) => Object.assign(new Error(message), { status: 400 });

// ── Decisions ────────────────────────────────────────────────────────────────
export const DECISIONS = Object.freeze({
  AUTHORIZED: "AUTHORIZED",
  AUTHORIZED_WITH_APPROVAL: "AUTHORIZED_WITH_APPROVAL",
  MISSING_INFORMATION: "MISSING_INFORMATION",
  INVALID_INPUT: "INVALID_INPUT",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  RESOURCE_NOT_FOUND: "RESOURCE_NOT_FOUND",
  RESOURCE_OUT_OF_SCOPE: "RESOURCE_OUT_OF_SCOPE",
  UNSUPPORTED_ACTION: "UNSUPPORTED_ACTION",
  POLICY_BLOCKED: "POLICY_BLOCKED",
});

const STATUS_FOR = {
  MISSING_INFORMATION: 400, INVALID_INPUT: 400, PERMISSION_DENIED: 403, RESOURCE_NOT_FOUND: 404,
  RESOURCE_OUT_OF_SCOPE: 403, UNSUPPORTED_ACTION: 400, POLICY_BLOCKED: 403,
};

/** An authorization refusal with its decision code. */
export function deny(decision, message, extra = {}) {
  return Object.assign(new Error(message), { decision, status: STATUS_FOR[decision] ?? 400, ...extra });
}

export const RISK = Object.freeze({ LOW: 1, MODERATE: 2, HIGH: 3, CRITICAL: 4 });
export const RISK_LABEL = { 1: "low", 2: "moderate", 3: "high", 4: "critical" };

// ── Field types ──────────────────────────────────────────────────────────────
const str = (max, o = {}) => ({ type: "string", max, ...o });
const id = (o = {}) => ({ type: "id", ...o });
const email = (o = {}) => ({ type: "email", max: 254, ...o });
const num = (min, max, o = {}) => ({ type: "number", min, max, ...o });
const int = (min, max, o = {}) => ({ type: "integer", min, max, ...o });
const oneOf = (values, o = {}) => ({ type: "enum", values, ...o });
const date = (o = {}) => ({ type: "date", ...o });
const bool = (o = {}) => ({ type: "boolean", ...o });
const list = (max, itemMax, o = {}) => ({ type: "list", max, itemMax, ...o });
const records = (max, fields, o = {}) => ({ type: "records", max, fields, ...o });
const required = { required: true };

// Stages a model may move a lead between. Closed stages need crm_close_deal.
const OPEN_STAGES = ["new", "contacted", "qualified", "proposal", "negotiation"];
const CLOSED_DB_STAGES = new Set(["closed_won", "closed_lost"]);
const ADMIN_ROLE_NAMES = new Set(["enterprise_admin", "system_admin"]);

const D = DECISIONS;

async function findInTenant(model, tenantId, recordId, label) {
  const row = await prisma[model].findFirst({ where: { id: recordId, tenantId } });
  if (!row) throw deny(D.RESOURCE_NOT_FOUND, `No ${label} with that id in this workspace.`);
  return row;
}

async function activeColleague(tenantId, userId) {
  const user = await prisma.user.findFirst({ where: { id: userId, tenantId, isActive: true }, select: { id: true } });
  if (!user) throw deny(D.RESOURCE_NOT_FOUND, "The assignee must be an active member of this workspace.");
  return user.id;
}

/** Someone else's work needs `elevated`; your own doesn't. */
function ownOrElevated(ctx, ownerId, action, what) {
  if (ownerId === ctx.userId) return;
  if (!ctx.can(action.elevated)) {
    throw deny(D.PERMISSION_DENIED, `${what} belongs to someone else. Acting on a colleague's work needs the ${action.elevated} permission.`);
  }
}

const target = (type, row, label) => ({ type, id: row.id, label: label ?? row.name ?? row.title ?? null });

export const ACTIONS = {
  // ── CRM ──────────────────────────────────────────────────────────────────
  crm_create_lead: {
    section: "crm", solution: "leads", permission: "crm.pipeline.manage", effect: "create", title: "Lead",
    risk: RISK.LOW, model: "crmOpportunity",
    description: "Create a new lead owned by the signed-in user. contactId links it to an existing contact.",
    input: {
      name: str(160, required),
      value: num(0, 1e12),
      source: oneOf(["Inbound", "Outbound", "Referral", "Website", "Event"]),
      probability: int(0, 100),
      contactId: id(),
    },
    async authorize(ctx, input) {
      if (input.contactId) await findInTenant("contact", ctx.tenantId, input.contactId, "contact");
      return null;
    },
    run: (ctx, input) => crm.createLead(ctx.tenantId, { ...input, stage: "new", ownerId: ctx.userId }),
  },

  crm_update_lead: {
    section: "crm", solution: "leads", permission: "crm.pipeline.manage", effect: "update", title: "Lead",
    risk: RISK.MODERATE, model: "crmOpportunity",
    description: "Move an open lead between open stages, or change its value or probability. Closing uses crm_close_deal.",
    input: {
      id: id(required),
      stage: oneOf(OPEN_STAGES),
      value: num(0, 1e12),
      probability: int(0, 100),
    },
    atLeastOne: ["stage", "value", "probability"],
    async authorize(ctx, input) {
      const lead = await findInTenant("crmOpportunity", ctx.tenantId, input.id, "lead");
      // Re-opening a won deal is as much a commercial decision as closing one.
      if (CLOSED_DB_STAGES.has(lead.stage)) {
        throw deny(D.POLICY_BLOCKED, "That deal is closed. Closed deals are changed in the CRM by a person, not by ExecAI.");
      }
      return target("deal", lead);
    },
    run: (ctx, { id: leadId, ...changes }) => crm.updateLead(ctx.tenantId, leadId, changes),
  },

  crm_link_contact: {
    section: "crm", solution: "leads", permission: "crm.pipeline.manage", effect: "update", title: "Deal contact",
    risk: RISK.MODERATE, model: "crmOpportunity",
    description: "Link a lead or deal to an existing contact, by both records' ids (never by name).",
    input: { opportunityId: id(required), contactId: id(required) },
    async authorize(ctx, input) {
      const deal = await findInTenant("crmOpportunity", ctx.tenantId, input.opportunityId, "lead or deal");
      await findInTenant("contact", ctx.tenantId, input.contactId, "contact");
      return target("deal", deal);
    },
    run: (ctx, { opportunityId, contactId }) => crm.updateDeal(ctx.tenantId, opportunityId, { contactId }, ctx.userId),
    verify: async (ctx, _result, input) => {
      const row = await prisma.crmOpportunity.findFirst({ where: { id: input.opportunityId, tenantId: ctx.tenantId }, select: { id: true, contactId: true } });
      return { ok: row?.contactId === input.contactId, ref: row?.id };
    },
  },

  crm_convert_lead: {
    section: "crm", solution: "leads", permission: "crm.pipeline.manage", effect: "update", title: "Lead conversion",
    risk: RISK.MODERATE, model: "crmOpportunity",
    description: "Convert a new lead into a qualified opportunity in the pipeline (its owner is notified).",
    input: { id: id(required) },
    async authorize(ctx, input) {
      const lead = await findInTenant("crmOpportunity", ctx.tenantId, input.id, "lead");
      if (lead.stage !== "prospecting") throw deny(D.POLICY_BLOCKED, "That lead is already in the pipeline.");
      return target("deal", lead);
    },
    run: (ctx, { id: leadId }) => crm.convertLead(ctx.tenantId, leadId, ctx.userId),
    verify: async (ctx, _r, input) => {
      const row = await prisma.crmOpportunity.findFirst({ where: { id: input.id, tenantId: ctx.tenantId }, select: { id: true, stage: true } });
      return { ok: row?.stage === "qualification", ref: row?.id };
    },
  },

  crm_close_deal: {
    section: "crm", solution: "opportunities", permission: "crm.pipeline.manage", effect: "close", title: "Deal outcome",
    risk: RISK.HIGH, model: "crmOpportunity",
    description: "Close an open deal as won or lost. A commercial commitment, so it always goes to a person for approval first.",
    input: { id: id(required), outcome: oneOf(["won", "lost"], required), reason: str(500) },
    async authorize(ctx, input) {
      const deal = await findInTenant("crmOpportunity", ctx.tenantId, input.id, "deal");
      if (CLOSED_DB_STAGES.has(deal.stage)) throw deny(D.POLICY_BLOCKED, "That deal is already closed.");
      return target("deal", deal);
    },
    consequences: (input, t) =>
      `Marks "${t?.label ?? "the deal"}" as closed ${input.outcome}. It leaves the open pipeline and counts in ${input.outcome === "won" ? "won revenue" : "loss"} reporting.`,
    run: (ctx, { id: dealId, outcome }) =>
      crm.updateDeal(ctx.tenantId, dealId, { stage: outcome === "won" ? "closed_won" : "closed_lost", ...(outcome === "won" ? { probability: 100 } : { probability: 0 }) }, ctx.userId),
    verify: async (ctx, _r, input) => {
      const row = await prisma.crmOpportunity.findFirst({ where: { id: input.id, tenantId: ctx.tenantId }, select: { id: true, stage: true } });
      return { ok: row?.stage === (input.outcome === "won" ? "closed_won" : "closed_lost"), ref: row?.id };
    },
  },

  crm_create_task: {
    section: "crm", solution: "activities", permission: null, elevated: "crm.activity.write",
    effect: "create", title: "CRM task", risk: RISK.LOW, model: "crmTask",
    description: "Create a CRM task. Only title is required. It is the signed-in user's own unless assigneeId names a colleague (needs extra permission). opportunityId links it to a deal.",
    input: {
      title: str(200, required),
      dueDate: date(),
      priority: oneOf(["low", "medium", "high", "urgent"]),
      taskType: oneOf(["call", "email", "meeting", "follow_up", "review"]),
      relatedCustomerName: str(160),
      opportunityId: id(),
      assigneeId: id(),
    },
    async authorize(ctx, input) {
      if (input.assigneeId && input.assigneeId !== ctx.userId) {
        if (!ctx.can(this.elevated)) {
          throw deny(D.PERMISSION_DENIED, "Assigning a task to someone else needs the crm.activity.write permission.");
        }
        await activeColleague(ctx.tenantId, input.assigneeId);
      }
      if (input.opportunityId) await findInTenant("crmOpportunity", ctx.tenantId, input.opportunityId, "deal");
      return null;
    },
    riskFor: (ctx, input) => (input.assigneeId && input.assigneeId !== ctx.userId ? RISK.MODERATE : RISK.LOW),
    run: (ctx, { taskType, assigneeId, ...input }) =>
      crm.createTask(ctx.tenantId, { ...input, task_type: taskType, userId: assigneeId || ctx.userId }, ctx.userId),
  },

  crm_bulk_create_tasks: {
    section: "crm", solution: "activities", permission: null, elevated: "crm.activity.write",
    effect: "create", title: "CRM tasks", risk: RISK.LOW,
    description: "Create several CRM tasks at once (e.g. a follow-up per account manager). Each item: title* and optional assigneeId, dueDate, priority, opportunityId. More tasks than the organization's bulk limit needs approval.",
    input: {
      tasks: records(100, {
        title: str(200, required),
        assigneeId: id(),
        dueDate: date(),
        priority: oneOf(["low", "medium", "high", "urgent"]),
        opportunityId: id(),
      }, required),
    },
    async authorize(ctx, input) {
      const others = [...new Set(input.tasks.map((t) => t.assigneeId).filter((a) => a && a !== ctx.userId))];
      if (others.length && !ctx.can(this.elevated)) {
        throw deny(D.PERMISSION_DENIED, "Assigning tasks to other people needs the crm.activity.write permission.");
      }
      for (const a of others) await activeColleague(ctx.tenantId, a);
      for (const o of new Set(input.tasks.map((t) => t.opportunityId).filter(Boolean))) {
        await findInTenant("crmOpportunity", ctx.tenantId, o, "deal");
      }
      return { type: "tasks", id: null, label: `${input.tasks.length} task(s)` };
    },
    riskFor(ctx, input, _t, policy) {
      if (input.tasks.length > (policy?.bulkLimit ?? 10)) return RISK.HIGH;
      return input.tasks.some((t) => t.assigneeId && t.assigneeId !== ctx.userId) ? RISK.MODERATE : RISK.LOW;
    },
    consequences: (input) => `Creates ${input.tasks.length} CRM task(s), notifying each assignee.`,
    // One at a time so each assignee is notified by the service; a failure part
    // way through is reported as a partial result, never as all-or-nothing.
    async run(ctx, { tasks }) {
      const created = [];
      const failed = [];
      for (const [i, t] of tasks.entries()) {
        try {
          const row = await crm.createTask(ctx.tenantId, {
            title: t.title, dueDate: t.dueDate, priority: t.priority, opportunityId: t.opportunityId,
            userId: t.assigneeId || ctx.userId,
          }, ctx.userId);
          created.push({ id: row.id, title: row.title, userId: row.userId });
        } catch {
          failed.push({ index: i, title: t.title });
        }
      }
      return { created, failed };
    },
    verify: async (ctx, result) => {
      const ids = result.created.map((t) => t.id);
      const found = ids.length ? await prisma.crmTask.count({ where: { id: { in: ids }, tenantId: ctx.tenantId } }) : 0;
      return { ok: found === ids.length && ids.length > 0, ref: ids.join(",").slice(0, 500), partial: result.failed.length > 0 };
    },
  },

  crm_update_task: {
    section: "crm", solution: "activities", permission: null, elevated: "crm.activity.write",
    effect: "update", title: "CRM task", risk: RISK.LOW, model: "crmTask",
    description: "Change a CRM task's title, priority, due date or status (pending|in_progress). Someone else's task needs extra permission.",
    input: {
      id: id(required),
      title: str(200),
      priority: oneOf(["low", "medium", "high", "urgent"]),
      dueDate: date(),
      status: oneOf(["pending", "in_progress"]),
    },
    atLeastOne: ["title", "priority", "dueDate", "status"],
    async authorize(ctx, input) {
      const task = await findInTenant("crmTask", ctx.tenantId, input.id, "task");
      ownOrElevated(ctx, task.userId, this, "That task");
      if (["completed", "cancelled"].includes(task.status)) throw deny(D.POLICY_BLOCKED, `That task is already ${task.status}.`);
      return { ...target("task", task), ownerId: task.userId };
    },
    riskFor: (ctx, _i, t) => (t?.ownerId && t.ownerId !== ctx.userId ? RISK.MODERATE : RISK.LOW),
    run: (ctx, { id: taskId, ...changes }) => crm.updateTask(ctx.tenantId, taskId, changes),
  },

  crm_reassign_task: {
    section: "crm", solution: "activities", permission: "crm.activity.write", effect: "update", title: "CRM task",
    risk: RISK.MODERATE, model: "crmTask",
    description: "Give a CRM task to another active member of the workspace.",
    input: { id: id(required), assigneeId: id(required) },
    async authorize(ctx, input) {
      const task = await findInTenant("crmTask", ctx.tenantId, input.id, "task");
      await activeColleague(ctx.tenantId, input.assigneeId);
      return target("task", task);
    },
    run: async (ctx, { id: taskId, assigneeId }) => prisma.crmTask.update({ where: { id: taskId }, data: { userId: assigneeId } }),
    verify: async (ctx, _r, input) => {
      const row = await prisma.crmTask.findFirst({ where: { id: input.id, tenantId: ctx.tenantId }, select: { id: true, userId: true } });
      return { ok: row?.userId === input.assigneeId, ref: row?.id };
    },
  },

  crm_complete_task: {
    section: "crm", solution: "activities", permission: null, elevated: "crm.activity.write",
    effect: "update", title: "CRM task", risk: RISK.LOW, model: "crmTask",
    description: "Mark one of the signed-in user's own open CRM tasks complete (someone else's needs extra permission).",
    input: { id: id(required) },
    async authorize(ctx, input) {
      const task = await findInTenant("crmTask", ctx.tenantId, input.id, "task");
      ownOrElevated(ctx, task.userId, this, "That task");
      if (["completed", "cancelled"].includes(task.status)) throw deny(D.POLICY_BLOCKED, `That task is already ${task.status}.`);
      return { ...target("task", task), ownerId: task.userId };
    },
    riskFor: (ctx, _i, t) => (t?.ownerId && t.ownerId !== ctx.userId ? RISK.MODERATE : RISK.LOW),
    async run(ctx, { id: taskId }) {
      const task = await prisma.crmTask.findFirst({ where: { id: taskId, tenantId: ctx.tenantId }, select: { title: true } });
      await crm.completeTask(ctx.tenantId, taskId);
      return { id: taskId, title: task?.title, status: "completed" };
    },
    verify: async (ctx, _r, input) => {
      const row = await prisma.crmTask.findFirst({ where: { id: input.id, tenantId: ctx.tenantId }, select: { id: true, status: true } });
      return { ok: row?.status === "completed", ref: row?.id };
    },
  },

  crm_schedule_meeting: {
    section: "crm", solution: "activities", permission: null, effect: "create", title: "Meeting",
    risk: RISK.LOW, model: "crmMeeting",
    description: "Put a meeting on the signed-in user's CRM calendar. zoom=true also creates a Zoom meeting hosted by them (needs their Zoom connected).",
    input: {
      title: str(160, required),
      scheduledAt: date(required),
      notes: str(1000),
      zoom: bool(),
    },
    async run(ctx, { zoom, ...input }) {
      const meeting = await crm.createMeeting(ctx.tenantId, { ...input, userId: ctx.userId }, ctx.userId);
      if (!zoom) return meeting;
      const { addZoomMeeting } = await import("../connections/workspace.service.js");
      return addZoomMeeting({ tenantId: ctx.tenantId, userId: ctx.userId, role: ctx.role }, meeting.id);
    },
  },

  crm_add_account_note: {
    section: "crm", solution: "accounts", permission: "crm.contact.write", effect: "create", title: "Account note",
    risk: RISK.LOW,
    description: "Add a note to a CRM account, attributed to the signed-in user.",
    input: { accountId: id(required), note: str(2000, required) },
    async authorize(ctx, input) {
      return target("contact", await findInTenant("contact", ctx.tenantId, input.accountId, "account"));
    },
    run: (ctx, { accountId, note }) => crm.addAccountNote(ctx.tenantId, accountId, { note }, ctx.userId),
    verify: async (_ctx, result) => ({ ok: !!result, ref: result?.id ?? null }),
  },

  // ── Marketing ────────────────────────────────────────────────────────────
  marketing_create_audience: {
    section: "marketing", solution: "engagement", permission: "marketing.audience.write", effect: "create", title: "Audience",
    risk: RISK.LOW, model: "marketingAudience",
    description: "Create a DRAFT audience segment. It is not active until a person activates it.",
    input: {
      name: str(120, required),
      // Lookalikes are derived from a source audience in the UI; creating one by
      // name alone would be a lookalike of nothing.
      type: oneOf(["behavioral", "firmographic", "demographic", "intent"]),
      description: str(500),
    },
    run: (ctx, input) => marketing.createAudience(ctx.tenantId, input),
  },

  marketing_create_experiment: {
    section: "marketing", solution: "intelligence", permission: "marketing.experiment.write", effect: "create", title: "Experiment",
    risk: RISK.LOW, model: "marketingExperiment",
    description: "Create a DRAFT experiment. It does not start until a person starts it.",
    input: {
      name: str(120, required),
      type: oneOf(["a/b", "multivariate", "split"]),
      metric: oneOf(["conversion_rate", "click_rate", "engagement"]),
      hypothesis: str(500),
    },
    run: (ctx, input) => marketing.createExperiment(ctx.tenantId, input),
  },

  marketing_draft_email_campaign: {
    section: "marketing", solution: "engagement", permission: "marketing.campaign.create", effect: "create", title: "Email campaign draft",
    risk: RISK.LOW, model: "marketingCampaign",
    description: "Draft an email campaign. Only name is required. It stays a draft; sending is a separate action that needs approval.",
    input: {
      name: str(160, required),
      subject: str(300),
      audienceId: id(),
      fromName: str(80),
      htmlBody: str(20000),
    },
    async authorize(ctx, input) {
      if (input.audienceId) await findInTenant("marketingAudience", ctx.tenantId, input.audienceId, "audience");
      return null;
    },
    run: (ctx, input) => emailCampaigns.createEmailCampaign(ctx.tenantId, ctx.userId, input),
  },

  marketing_update_email_draft: {
    section: "marketing", solution: "engagement", permission: "marketing.campaign.create", effect: "update", title: "Email campaign draft",
    risk: RISK.MODERATE, model: "marketingCampaign",
    description: "Change a DRAFT email campaign's name, subject, audience, sender name or body.",
    input: {
      id: id(required),
      name: str(160),
      subject: str(300),
      audienceId: id(),
      fromName: str(80),
      htmlBody: str(20000),
    },
    atLeastOne: ["name", "subject", "audienceId", "fromName", "htmlBody"],
    async authorize(ctx, input) {
      const c = await findInTenant("marketingCampaign", ctx.tenantId, input.id, "campaign");
      if (c.status !== "draft") throw deny(D.POLICY_BLOCKED, `A ${c.status} campaign can't be edited.`);
      if (input.audienceId) await findInTenant("marketingAudience", ctx.tenantId, input.audienceId, "audience");
      return target("campaign", c);
    },
    run: (ctx, { id: campaignId, ...changes }) => emailCampaigns.updateEmailCampaign(ctx.tenantId, campaignId, changes),
  },

  marketing_send_email_campaign: {
    section: "marketing", solution: "engagement", permission: "marketing.email.send", effect: "send", title: "Email campaign send",
    risk: RISK.HIGH, external: true, externalComms: true, model: "marketingCampaign",
    description: "Send a drafted email campaign to its audience (consented contacts only). Bulk external email, so it always needs approval first.",
    input: { id: id(required) },
    async authorize(ctx, input) {
      const c = await findInTenant("marketingCampaign", ctx.tenantId, input.id, "campaign");
      if (c.status !== "draft") throw deny(D.POLICY_BLOCKED, `A ${c.status} campaign can't be sent.`);
      return target("campaign", c);
    },
    consequences: (_i, t) =>
      `Sends "${t?.label ?? "the campaign"}" to everyone in its audience who has recorded email consent and isn't suppressed. Email that has gone out can't be recalled.`,
    run: (ctx, { id: campaignId }) => emailCampaigns.start(ctx.tenantId, campaignId),
    // Queued with the provider is all we can confirm here; delivery is reported
    // per recipient later by provider webhooks.
    verify: async (ctx, result, input) => {
      const row = await prisma.marketingCampaign.findFirst({ where: { id: input.id, tenantId: ctx.tenantId }, select: { id: true, status: true } });
      return { ok: ["running", "completed"].includes(row?.status) && result?.queued > 0, ref: row?.id, external: "submitted" };
    },
  },

  // ── Network ──────────────────────────────────────────────────────────────
  network_acknowledge_alert: {
    section: "network", permission: "network.alerts.manage", effect: "update", title: "Alert",
    risk: RISK.MODERATE, model: "networkAlert",
    description: "Acknowledge an open network alert. Never resolves it.",
    input: { id: id(required) },
    async authorize(ctx, input) {
      const alert = await findInTenant("networkAlert", ctx.tenantId, input.id, "alert");
      // The service would happily set a RESOLVED alert back to acknowledged,
      // quietly reopening it. Only an open alert can be acknowledged.
      if (alert.status !== "open") throw deny(D.POLICY_BLOCKED, `That alert is already ${alert.status}.`);
      return target("alert", alert);
    },
    run: (ctx, { id: alertId }) => network.acknowledgeAlert(ctx.tenantId, alertId),
  },

  network_open_incident: {
    section: "network", permission: "network.incidents.manage", effect: "create", title: "Incident",
    risk: RISK.LOW, model: "networkIncident",
    description: "Open a new network incident.",
    input: {
      title: str(160, required),
      severity: oneOf(["low", "medium", "high", "critical"]),
      description: str(2000),
    },
    // Built field by field: the service spreads whatever it's given into the row,
    // so passing the model's object through would let it set status or ids.
    run: (ctx, { title, severity, description }) =>
      network.createIncident(ctx.tenantId, { title, severity: severity ?? "medium", description: description ?? null, status: "open" }),
  },

  network_request_change: {
    section: "network", permission: "network.changes.request", effect: "create", title: "Change request",
    risk: RISK.LOW, model: "networkChange",
    description: "Submit a network change request for approval. It is always created PENDING; ExecAI cannot approve it or apply the change.",
    input: {
      title: str(160, required),
      description: str(2000),
      priority: oneOf(["low", "medium", "high", "urgent"]),
    },
    // Same mass-assignment guard as incidents — and here it matters more: a
    // request created with status "approved" would skip the approval entirely.
    run: (ctx, { title, description, priority }) =>
      network.createChange(ctx.tenantId, { title, description: description ?? null, priority: priority ?? "medium", status: "pending" }),
  },

  // ── Business Services ────────────────────────────────────────────────────
  // The whole section is admin-only (see access.policy), so these need no
  // permission key: nobody who isn't an admin reaches the section gate.
  services_create_goal: {
    section: "services", solution: "strategic", permission: null, effect: "create", title: "Strategic goal",
    risk: RISK.LOW, model: "bizGoal",
    description: "Create a strategic goal in planning status at 0% progress.",
    input: {
      title: str(160, required),
      category: str(40),
      description: str(1000),
      targetDate: date(),
      priority: oneOf(["low", "medium", "high"]),
    },
    run: (ctx, { targetDate, ...input }) =>
      services.createGoal(ctx.tenantId, { ...input, target_date: targetDate ?? null, progress: 0, status: "planning" }),
  },

  services_update_goal_progress: {
    section: "services", solution: "strategic", permission: null, effect: "update", title: "Strategic goal",
    risk: RISK.MODERATE, model: "bizGoal",
    description: "Record progress (0–100) on a strategic goal, optionally with a new status.",
    input: {
      id: id(required),
      progress: int(0, 100, required),
      status: oneOf(["planning", "in_progress", "at_risk", "completed"]),
    },
    authorize: async (ctx, input) => target("goal", await findInTenant("bizGoal", ctx.tenantId, input.id, "goal")),
    run: (ctx, { id: goalId, ...changes }) => services.updateGoal(ctx.tenantId, goalId, changes),
  },

  services_draft_sop: {
    section: "services", solution: "operation", permission: null, effect: "create", title: "SOP draft",
    risk: RISK.LOW, model: "bizSOP",
    description: "Draft a standard operating procedure. Created as DRAFT so a person reviews it before anyone follows it.",
    input: {
      title: str(160, required),
      department: str(60, required),
      description: str(1000),
      steps: list(30, 300),
    },
    run: (ctx, input) => services.createSOP(ctx.tenantId, { ...input, steps: input.steps ?? [], status: "draft", version: "0.1" }),
  },

  // Team & projects — coordinating people is the managerial core. Assignees
  // are workspace members (ids from services_team_workload); the service
  // refuses anyone outside this workspace and notifies the person assigned.
  services_create_project: {
    section: "services", solution: "team", permission: null, effect: "create", title: "Project",
    risk: RISK.LOW, model: "bizProject",
    description: "Create a project in planning status at 0% progress.",
    input: {
      name: str(160, required),
      description: str(1000),
      priority: oneOf(["low", "medium", "high", "urgent"]),
      budget: num(0, 1e12),
      startDate: date(),
      endDate: date(),
    },
    run: (ctx, { startDate, endDate, ...input }) =>
      services.createProject(ctx.tenantId, { ...input, start_date: startDate ?? null, end_date: endDate ?? null, status: "planning", progress: 0 }),
  },

  services_update_project_progress: {
    section: "services", solution: "team", permission: null, effect: "update", title: "Project",
    risk: RISK.MODERATE, model: "bizProject",
    description: "Record progress (0–100) on a project, optionally with a new status.",
    input: {
      id: id(required),
      progress: int(0, 100, required),
      status: oneOf(["planning", "in_progress", "review", "completed"]),
    },
    authorize: async (ctx, input) => target("project", await findInTenant("bizProject", ctx.tenantId, input.id, "project")),
    run: (ctx, { id: projectId, ...changes }) => services.updateProject(ctx.tenantId, projectId, changes),
  },

  services_assign_task: {
    section: "services", solution: "team", permission: null, effect: "create", title: "Team task",
    risk: RISK.MODERATE, model: "bizTask",
    description: "Create a team task and assign it to a workspace member (they are notified).",
    input: {
      title: str(200, required),
      assigneeId: id(required),
      projectId: id(),
      description: str(1000),
      priority: oneOf(["low", "medium", "high", "urgent"]),
      dueDate: date(),
    },
    async authorize(ctx, input) {
      if (input.projectId) await findInTenant("bizProject", ctx.tenantId, input.projectId, "project");
      return null;
    },
    run: (ctx, { assigneeId, projectId, dueDate, ...input }) =>
      services.createTask(ctx.tenantId, {
        ...input, assignee: assigneeId, project_id: projectId ?? null, due_date: dueDate ?? null, status: "todo",
      }, ctx.userId),
  },

  services_update_task_status: {
    section: "services", solution: "team", permission: null, effect: "update", title: "Team task",
    risk: RISK.MODERATE, model: "bizTask",
    description: "Move a team task to todo, in_progress, review or done.",
    input: {
      id: id(required),
      status: oneOf(["todo", "in_progress", "review", "done"], required),
    },
    authorize: async (ctx, input) => target("task", await findInTenant("bizTask", ctx.tenantId, input.id, "task")),
    run: (ctx, { id: taskId, status }) => services.updateTask(ctx.tenantId, taskId, { status }, ctx.userId),
  },

  // ── Enterprise workspace (administrators only) ───────────────────────────
  workspace_invite_member: {
    section: "workspace", adminOnly: true, permission: null, effect: "create", title: "Member invitation",
    risk: RISK.MODERATE, model: "user",
    description: "Invite a new employee (they get an email with their employee ID). roleId must be one of this organization's non-administrator roles; omit it for the default role.",
    input: {
      email: email(required),
      firstName: str(80, required),
      lastName: str(80, required),
      roleId: id(),
      department: str(60),
      jobTitle: str(120),
    },
    async authorize(ctx, input) {
      if (!input.roleId) return { type: "user", id: null, label: input.email };
      const role = await prisma.role.findFirst({
        where: { id: input.roleId, tenantId: ctx.tenantId },
        select: { id: true, name: true, _count: { select: { rolePermissions: true } } },
      });
      if (!role) throw deny(D.RESOURCE_NOT_FOUND, "That role doesn't exist in this organization.");
      return { type: "user", id: null, label: input.email, roleName: role.name, rolePermissions: role._count.rolePermissions };
    },
    // An administrator invite is never ExecAI's to make; a role that carries
    // grants is "inviting someone into a privileged role" and needs sign-off.
    riskFor(_ctx, _input, t) {
      if (t?.roleName && ADMIN_ROLE_NAMES.has(t.roleName)) return RISK.CRITICAL;
      return t?.rolePermissions > 0 ? RISK.HIGH : RISK.MODERATE;
    },
    consequences: (input, t) => `Creates an invited account for ${input.email}${t?.roleName ? ` in the ${t.roleName} role` : ""} and emails them their sign-up details.`,
    run: (ctx, input) => inviteMember(ctx.tenantId, ctx.userId, input),
    externalComms: false,
  },

  workspace_change_member_role: {
    section: "workspace", adminOnly: true, permission: null, effect: "update", title: "Member role",
    risk: RISK.HIGH, model: "user",
    description: "Move a member to another of this organization's roles (changes what they can access). Always needs approval; administrator roles are never changed by ExecAI.",
    input: { userId: id(required), roleId: id(required) },
    async authorize(ctx, input) {
      if (input.userId === ctx.userId) throw deny(D.POLICY_BLOCKED, "ExecAI can't change your own access.");
      const [member, role] = await Promise.all([
        prisma.user.findFirst({ where: { id: input.userId, tenantId: ctx.tenantId }, select: { id: true, firstName: true, lastName: true, role: { select: { name: true } } } }),
        prisma.role.findFirst({ where: { id: input.roleId, tenantId: ctx.tenantId }, select: { id: true, name: true } }),
      ]);
      if (!member) throw deny(D.RESOURCE_NOT_FOUND, "No member with that id in this workspace.");
      if (!role) throw deny(D.RESOURCE_NOT_FOUND, "That role doesn't exist in this organization.");
      return {
        type: "user", id: member.id, label: `${member.firstName} ${member.lastName}`.trim(),
        fromRole: member.role?.name ?? null, toRole: role.name,
      };
    },
    riskFor(_ctx, _input, t) {
      return ADMIN_ROLE_NAMES.has(t?.toRole) || ADMIN_ROLE_NAMES.has(t?.fromRole) ? RISK.CRITICAL : RISK.HIGH;
    },
    consequences: (_i, t) => `Moves ${t?.label ?? "the member"} from ${t?.fromRole ?? "no role"} to ${t?.toRole}. Their access changes on their next request.`,
    run: (ctx, { userId, roleId }) => changeMemberRole(ctx.tenantId, ctx.userId, userId, roleId),
    verify: async (ctx, _r, input) => {
      const row = await prisma.user.findFirst({ where: { id: input.userId, tenantId: ctx.tenantId }, select: { id: true, roleId: true } });
      return { ok: row?.roleId === input.roleId, ref: row?.id };
    },
  },
};

/**
 * Operations ExecAI refuses whoever asks. Listed so the refusal is explicit
 * (POLICY_BLOCKED with a reason) rather than "unsupported", and so the model
 * is told up front. No tenant setting can unlock these.
 */
export const PROHIBITED = {
  workspace_delete_enterprise: "Deleting the enterprise account is done by an administrator in Settings, with its grace period.",
  workspace_grant_admin: "Making someone an administrator, or a platform administrator, is never done by ExecAI.",
  execai_change_policy: "ExecAI can't change its own permissions, approval rules or kill switch.",
  audit_disable: "Audit logging can't be turned off or deleted.",
  data_mass_erase: "Permanently erasing business data in bulk is done through data governance, not ExecAI.",
  security_change_auth: "Sign-in, SSO and MFA security settings are changed by an administrator directly.",
  tenant_cross_access: "Another enterprise's information is never accessible.",
  approval_bypass: "Approval requirements can't be skipped.",
};

/** Permission keys the actions introduce. Inserted by migration so they can be granted. */
export const ACTION_PERMISSIONS = [...new Set(
  Object.values(ACTIONS).flatMap((a) => [a.permission, a.elevated]).filter(Boolean),
)].sort();

// ── Authorization (permissions only — approvals are execai/approvalPolicy) ───
const ADMIN_ROLES = new Set(["enterprise_admin", "system_admin"]);
export const isAdminRole = (role) => ADMIN_ROLES.has(role);

function sectionAllowed(action, access, role) {
  if (action.section === "workspace") return isAdminRole(role);
  return hasSolutionAccess(access, action.section, action.solution);
}

/** May this caller take this action at all? (Resource-level checks are `authorize`.) */
export function canPerform(action, { access, role, permissions = new Set() } = {}) {
  if (!action || action.prohibited) return false;
  if (action.adminOnly && !isAdminRole(role)) return false;
  if (!sectionAllowed(action, access, role)) return false;
  if (isAdminRole(role)) return true;
  return !action.permission || permissions.has(action.permission);
}

/** The actions this caller may see — and therefore the only ones the model is offered. */
export function actionCatalog(access, { role, permissions = new Set() } = {}) {
  return Object.entries(ACTIONS)
    .filter(([, action]) => canPerform(action, { access, role, permissions }))
    .map(([name, action]) => ({ name, ...action }));
}

export const getAction = (name) => (typeof name === "string" && Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : null);

// ── Input validation ─────────────────────────────────────────────────────────
// Every action's input is checked here against its declared fields, regardless
// of what the provider claims about schema enforcement — models invent fields.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function coerceField(name, spec, raw) {
  switch (spec.type) {
    case "string": {
      if (typeof raw !== "string") throw err(`${name} must be text.`);
      const v = raw.trim();
      if (!v) throw err(`${name} cannot be empty.`);
      if (v.length > spec.max) throw err(`${name} must be ${spec.max} characters or fewer.`);
      return v;
    }
    case "id": {
      if (typeof raw !== "string" || !raw.trim() || raw.length > 200) throw err(`${name} must be a record id.`);
      return raw.trim();
    }
    case "email": {
      if (typeof raw !== "string" || raw.length > spec.max || !EMAIL.test(raw.trim())) throw err(`${name} must be an email address.`);
      return raw.trim().toLowerCase();
    }
    case "number":
    case "integer": {
      const v = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof v !== "number" || !Number.isFinite(v)) throw err(`${name} must be a number.`);
      if (spec.type === "integer" && !Number.isInteger(v)) throw err(`${name} must be a whole number.`);
      if (v < spec.min || v > spec.max) throw err(`${name} must be between ${spec.min} and ${spec.max}.`);
      return v;
    }
    case "enum": {
      if (!spec.values.includes(raw)) throw err(`${name} must be one of: ${spec.values.join(", ")}.`);
      return raw;
    }
    case "boolean": {
      if (raw === true || raw === "true") return true;
      if (raw === false || raw === "false") return false;
      throw err(`${name} must be true or false.`);
    }
    case "date": {
      if (typeof raw !== "string" || raw.length > 40) throw err(`${name} must be an ISO date.`);
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) throw err(`${name} must be an ISO date.`);
      const year = d.getUTCFullYear();
      if (year < 2000 || year > 2100) throw err(`${name} is out of range.`);
      return raw;
    }
    case "list": {
      if (!Array.isArray(raw) || raw.length > spec.max) throw err(`${name} must be a list of at most ${spec.max} items.`);
      return raw.map((item, i) => coerceField(`${name}[${i}]`, { type: "string", max: spec.itemMax }, item));
    }
    case "records": {
      if (!Array.isArray(raw) || !raw.length || raw.length > spec.max) throw err(`${name} must be a list of 1 to ${spec.max} items.`);
      return raw.map((item, i) => validateFields(spec.fields, item, `${name}[${i}].`));
    }
    default:
      throw err(`${name} has an unsupported type.`);
  }
}

function validateFields(fields, raw, prefix = "") {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw err(`${prefix || "Action input"} must be an object.`);
  const unknown = Object.keys(raw).filter((k) => !Object.hasOwn(fields, k));
  if (unknown.length) throw err(`Not accepted for this action: ${unknown.map((k) => prefix + k).join(", ")}.`);
  const out = {};
  for (const [name, spec] of Object.entries(fields)) {
    const present = raw[name] !== undefined && raw[name] !== null && raw[name] !== "";
    if (!present) {
      if (spec.required) throw err(`${prefix}${name} is required.`);
      continue;
    }
    out[name] = coerceField(prefix + name, spec, raw[name]);
  }
  return out;
}

/**
 * Required fields that are absent. Checked before anything else so a request
 * that is merely incomplete is answered with exactly what's missing — not
 * mistaken for a permission problem or a bad value.
 */
export function missingFields(action, raw) {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const missing = Object.entries(action.input)
    .filter(([name, spec]) => spec.required && (given[name] === undefined || given[name] === null || given[name] === ""))
    .map(([name]) => name);
  if (!missing.length && action.atLeastOne && !action.atLeastOne.some((k) => given[k] !== undefined && given[k] !== null)) {
    return [`one of: ${action.atLeastOne.join(", ")}`];
  }
  return missing;
}

/** Validate and normalize `raw` for `action`. Unknown fields are an error. */
export function validateInput(action, raw) {
  const out = validateFields(action.input, raw);
  if (action.atLeastOne && !action.atLeastOne.some((k) => k in out)) {
    throw err(`Provide at least one of: ${action.atLeastOne.join(", ")}.`);
  }
  return out;
}

/** One compact line per action, for the model's tool description. */
export function describeAction(name, action) {
  const fields = Object.entries(action.input).map(([field, spec]) => {
    const kind = spec.type === "enum" ? spec.values.join("|")
      : spec.type === "list" ? "string[]"
      : spec.type === "records" ? `[{${Object.entries(spec.fields).map(([f, s]) => `${f}${s.required ? "*" : ""}`).join(",")}}]`
      : spec.type;
    return `${field}${spec.required ? "*" : ""}:${kind}`;
  });
  // Compact on purpose: this line is sent with every model turn for every
  // action the caller may take, and token-per-minute limits are real. The name
  // and fields carry the meaning; the general rules live in the system prompt.
  const gate = action.risk >= RISK.HIGH ? " [needs approval]" : "";
  return `${name}(${fields.join(", ")})${gate}`;
}

/** A caller's `can(permission)`: admins hold everything grantable. */
export const canFor = (ctx) => (permission) => !permission || isAdminRole(ctx.role) || ctx.permissions.has(permission);

/**
 * Validate, authorize and run one action directly, with no approval step.
 * Used by tests and by the execution engine once a decision has been made;
 * ExecAI's tools go through execai/engine.js, which adds approvals, the
 * ledger, idempotency and verification.
 */
export async function performAction(name, rawInput, ctx) {
  const action = getAction(name);
  if (!canPerform(action, ctx)) throw deny(D.PERMISSION_DENIED, "That action is not available to you.");
  const input = validateInput(action, rawInput);
  const full = { ...ctx, can: canFor(ctx) };
  if (action.authorize) await action.authorize.call(action, full, input);
  const result = await action.run(full, input);
  return { action, input, result };
}
