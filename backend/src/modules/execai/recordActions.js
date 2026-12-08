/**
 * The generic record tools (create_record / update_record) as registry actions,
 * so they pass through the same permission resolver, approval policy, ledger
 * and verification as everything else. Ids look like "record.create:tasks".
 */
import prisma from "../../config/database.js";
import { getResource, requiredFields } from "../api/api.resources.js";
import { create as createRecord, update as updateRecord } from "../api/api.service.js";
import { DECISIONS as D, RISK, deny } from "../assistant/assistant.actions.js";

const RESOURCE_SOLUTIONS = {
  contacts: "accounts", opportunities: "opportunities", tasks: "activities", tickets: "service",
  campaigns: "engagement", projects: "team", "team-tasks": "team",
};

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
const cache = new Map();

export function getRecordAction(actionId) {
  if (typeof actionId !== "string") return null;
  const m = /^record\.(create|update):([a-z-]+)$/.exec(actionId);
  if (!m) return null;
  if (cache.has(actionId)) return cache.get(actionId);
  const [, effect, resourceId] = m;
  const resource = getResource(resourceId);
  if (!resource || resource.readOnly || resourceId === "transactions") return null;

  const action = {
    id: actionId,
    record: true,
    resourceId,
    section: resource.module,
    solution: RESOURCE_SOLUTIONS[resourceId],
    effect,
    title: resource.name,
    model: resource.model,
    elevated: resourceId === "tasks" ? "crm.activity.write" : null,
    // An ordinary new record is low risk; changing an existing one (customer
    // details, a campaign) is moderate and always audited.
    risk: effect === "create" ? RISK.LOW : RISK.MODERATE,
    description: `${effect === "create" ? "Create" : "Update"} a ${resource.name} record.`,
    input: effect === "create"
      ? { fields: { type: "object", required: true } }
      : { id: { type: "id", required: true }, fields: { type: "object", required: true } },

    /** Same rule set the tool catalog is built from (assistant.policy.writableResources). */
    // `ctx.writable` is built from the caller's plan, department and role
    // permissions (the engine fills it in); a resource outside those isn't in it.
    allowed(ctx) {
      return ctx.writable?.some((w) => w.id === resourceId && w[effect]) ?? false;
    },
    validate(raw) {
      if (!isObject(raw)) throw bad("Action input must be an object.");
      const extra = Object.keys(raw).filter((k) => !(k in this.input));
      if (extra.length) throw bad(`Not accepted for this action: ${extra.join(", ")}.`);
      if (!isObject(raw.fields) || !Object.keys(raw.fields).length) throw bad("fields must be an object with at least one field.");
      if (effect === "update" && (typeof raw.id !== "string" || !raw.id.trim())) throw bad("id must be a record id.");
      return effect === "create" ? { fields: { ...raw.fields } } : { id: raw.id.trim(), fields: { ...raw.fields } };
    },
    async authorize(ctx, input) {
      if (effect === "create") {
        // Required record fields come from the resource definition, so the
        // model is asked for what the backend needs and nothing more.
        const missing = requiredFields(resource).filter((f) => input.fields[f] === undefined || input.fields[f] === null || input.fields[f] === "");
        if (missing.length) throw deny(D.MISSING_INFORMATION, `Needed before this can run: ${missing.join(", ")}.`, { missing });
        if (resourceId === "tasks") {
          if (input.fields.userId === undefined || input.fields.userId === null) input.fields.userId = ctx.userId;
          if (input.fields.userId !== ctx.userId) {
            if (!ctx.can("crm.activity.write")) {
              throw deny(D.PERMISSION_DENIED, "You can create tasks for yourself. Assigning one to someone else needs the \"Manage colleagues' activities\" permission.");
            }
            const member = await prisma.user.findFirst({ where: { id: String(input.fields.userId), tenantId: ctx.tenantId, isActive: true }, select: { id: true } });
            if (!member) throw deny(D.RESOURCE_NOT_FOUND, "The assignee must be an active member of this workspace.");
          }
        }
        return null;
      }
      const row = await prisma[resource.model].findFirst({ where: { id: input.id, tenantId: ctx.tenantId } });
      if (!row) throw deny(D.RESOURCE_NOT_FOUND, `No ${resource.name} with that id in this workspace.`);
      if (resourceId === "tasks" && row.userId !== ctx.userId && !ctx.can("crm.activity.write")) {
        throw deny(D.PERMISSION_DENIED, "That task belongs to someone else.");
      }
      return { type: resourceId, id: row.id, label: row.name ?? row.title ?? row.subject ?? null };
    },
    riskFor(ctx, input) {
      if (resourceId === "tasks" && input.fields?.userId && input.fields.userId !== ctx.userId) return RISK.MODERATE;
      return this.risk;
    },
    run: (_ctx, input) => (effect === "create"
      ? prisma.$transaction((tx) => createRecord(resourceId, input.fields, tx))
      : prisma.$transaction((tx) => updateRecord(resourceId, input.id, input.fields, tx))),
  };
  cache.set(actionId, action);
  return action;
}
