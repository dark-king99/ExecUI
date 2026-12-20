/**
 * Cadences and playbooks: lists of steps that become real CRM tasks.
 *
 * A step is { title, type, day }: what to do, how, and how many days after the
 * start it's due. Putting a deal through a cadence, or running a playbook,
 * creates one task per step for the deal's owner. Nothing is sent to the
 * customer automatically; a person does each step and ticks it off.
 */
import prisma from "../../config/database.js";
import { notify } from "../notifications/notifications.service.js";
import { ConflictError, NotFoundError, ValidationError } from "../../lib/errors.js";

const TYPES = new Set(["call", "email", "meeting", "follow_up", "review"]);
const MAX_STEPS = 30;
const DAY = 86_400_000;

export function cleanSteps(raw) {
  const steps = (Array.isArray(raw) ? raw : []).map((s) => ({
    title: String(s?.title ?? "").trim().slice(0, 200),
    type: TYPES.has(s?.type) ? s.type : "follow_up",
    day: Math.min(365, Math.max(0, Math.round(Number(s?.day) || 0))),
  })).filter((s) => s.title).sort((a, b) => a.day - b.day);
  if (!steps.length) throw new ValidationError("Add at least one step. Each step becomes a task.");
  if (steps.length > MAX_STEPS) throw new ValidationError(`Use ${MAX_STEPS} steps or fewer.`);
  return steps;
}

const nameOf = (data) => {
  const name = String(data?.name ?? "").trim().slice(0, 160);
  if (!name) throw new ValidationError("A name is required");
  return name;
};

function patch(data) {
  const out = {};
  if (data.name !== undefined) out.name = nameOf(data);
  if (data.description !== undefined) out.description = String(data.description ?? "").trim().slice(0, 500) || null;
  if (data.active !== undefined) out.active = !!data.active;
  if (data.stepList !== undefined) { out.stepList = cleanSteps(data.stepList); out.steps = out.stepList.length; }
  return out;
}

async function createTasks(tenantId, actorId, deal, { name, stepList }) {
  const steps = Array.isArray(stepList) ? stepList : [];
  if (!steps.length) throw new ValidationError(`“${name}” has no steps yet. Edit it and add some first.`);
  const owner = deal?.ownerId ?? actorId;
  const start = Date.now();
  await prisma.crmTask.createMany({
    data: steps.map((s) => ({
      tenantId, userId: owner, opportunityId: deal?.id ?? null,
      title: s.title, task_type: s.type, status: "pending", priority: "medium",
      due_date: new Date(start + s.day * DAY), relatedCustomerName: deal?.contact?.name ?? deal?.name ?? null,
    })),
  });
  if (deal) {
    await prisma.auditLog.create({
      data: { tenantId, userId: actorId, action: "deal_tasks_planned", resource: "deal", resourceId: deal.id, detail: `${name}: ${steps.length} task${steps.length === 1 ? "" : "s"} added` },
    }).catch(() => {});
  }
  if (owner !== actorId) {
    notify({ tenantId, userId: owner, type: "task", title: `${steps.length} new tasks: ${name}`, body: deal?.name ?? null, link: "/crm/activities" }).catch(() => {});
  }
  return steps.length;
}

const findDeal = async (tenantId, id, { open = true } = {}) => {
  const deal = await prisma.crmOpportunity.findFirst({ where: { id: String(id), tenantId }, include: { contact: { select: { name: true } } } });
  if (!deal) throw new NotFoundError("Deal not found");
  if (open && deal.status !== "active") throw new ValidationError("That deal is already closed.");
  return deal;
};

// ── Cadences ─────────────────────────────────────────────────────────────────
export const listSequences = async (tenantId) => {
  const rows = await prisma.crmSequence.findMany({
    where: { tenantId }, orderBy: { createdAt: "desc" },
    include: { enrollments: { select: { opportunityId: true } } },
  });
  return rows.map(({ enrollments, ...s }) => ({ ...s, enrolled: enrollments.length, dealIds: enrollments.map((e) => e.opportunityId) }));
};

export const createSequence = async (tenantId, data) => {
  const stepList = cleanSteps(data.stepList);
  return prisma.crmSequence.create({
    data: { tenantId, name: nameOf(data), description: data.description?.trim() || null, stepList, steps: stepList.length, active: data.active ?? true },
  });
};

export const updateSequence = (tenantId, id, data) =>
  prisma.crmSequence.update({ where: { id, tenantId }, data: patch(data) });

export const deleteSequence = async (tenantId, id) => {
  await prisma.crmSequence.delete({ where: { id, tenantId } });
  return { deleted: true };
};

export async function enroll(tenantId, actorId, id, opportunityId) {
  const sequence = await prisma.crmSequence.findFirst({ where: { id, tenantId } });
  if (!sequence) throw new NotFoundError("Cadence not found");
  if (!sequence.active) throw new ValidationError("This cadence is paused.");
  if (!opportunityId) throw new ValidationError("Choose a lead or deal");
  const deal = await findDeal(tenantId, opportunityId);
  if (!sequence.stepList?.length) throw new ValidationError(`“${sequence.name}” has no steps yet. Edit it and add some first.`);
  try {
    await prisma.crmSequenceEnrollment.create({ data: { tenantId, sequenceId: id, opportunityId: deal.id, enrolledById: actorId } });
  } catch (err) {
    if (err.code === "P2002") throw new ConflictError(`${deal.name} is already in this cadence.`);
    throw err;
  }
  return { enrolled: true, tasks: await createTasks(tenantId, actorId, deal, sequence) };
}

// ── Playbooks ────────────────────────────────────────────────────────────────
export const listPlaybooks = (tenantId) =>
  prisma.crmPlaybook.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });

export const getPlaybook = async (tenantId, id) => {
  const row = await prisma.crmPlaybook.findFirst({ where: { id, tenantId } });
  if (!row) throw new NotFoundError("Playbook not found");
  return row;
};

export const createPlaybook = async (tenantId, data) => {
  const stepList = cleanSteps(data.stepList);
  return prisma.crmPlaybook.create({
    data: {
      tenantId, name: nameOf(data), description: data.description?.trim() || null,
      category: String(data.category ?? "Sales").slice(0, 60), stepList, steps: stepList.length, active: data.active ?? true,
    },
  });
};

export const updatePlaybook = (tenantId, id, data) =>
  prisma.crmPlaybook.update({
    where: { id, tenantId },
    data: { ...patch(data), ...(data.category !== undefined ? { category: String(data.category).slice(0, 60) } : {}) },
  });

export const deletePlaybook = async (tenantId, id) => {
  await prisma.crmPlaybook.delete({ where: { id, tenantId } });
  return { deleted: true };
};

/** Run on a deal (tasks go to its owner) or on its own (tasks go to whoever ran it). */
export async function runPlaybook(tenantId, actorId, id, opportunityId = null) {
  const playbook = await getPlaybook(tenantId, id);
  if (!playbook.active) throw new ValidationError("This playbook is switched off.");
  const deal = opportunityId ? await findDeal(tenantId, opportunityId, { open: false }) : null;
  const tasks = await createTasks(tenantId, actorId, deal, playbook);
  const updated = await prisma.crmPlaybook.update({ where: { id, tenantId }, data: { runs: { increment: 1 }, lastRunAt: new Date() } });
  return { started: true, playbookId: id, tasks, runs: updated.runs, startedAt: updated.lastRunAt };
}
