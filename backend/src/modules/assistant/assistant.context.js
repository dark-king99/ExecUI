/**
 * Screen context: what the person is looking at when they ask ExecAI something,
 * so "create a follow-up for this customer" needs no extra question.
 *
 * The browser only names a page and a record id. Everything else is looked up
 * here, inside the caller's tenant and only in modules they can access; an id
 * from another tenant, or a module they can't open, simply yields no record.
 * The result is handed to the model as data, never as instructions, and it
 * never stands in for a permission check — the action is authorized on its own.
 */
import prisma from "../../config/database.js";

const RECORDS = {
  contact: { model: "contact", section: "crm", label: "name" },
  account: { model: "contact", section: "crm", label: "name" },
  deal: { model: "crmOpportunity", section: "crm", label: "name" },
  lead: { model: "crmOpportunity", section: "crm", label: "name" },
  opportunity: { model: "crmOpportunity", section: "crm", label: "name" },
  task: { model: "crmTask", section: "crm", label: "title" },
  campaign: { model: "marketingCampaign", section: "marketing", label: "name" },
  incident: { model: "networkIncident", section: "network", label: "title" },
};

export const SCREEN_RECORD_TYPES = Object.keys(RECORDS);

const PATH = /^\/[a-z0-9/_-]{0,160}$/i;

/** Shape check for the request body's `context`. Throws a 400 on anything odd. */
export function validateContext(context) {
  if (context === undefined || context === null) return null;
  const bad = () => Object.assign(new Error("ExecAI context must be { path, recordType, recordId }."), { status: 400 });
  if (typeof context !== "object" || Array.isArray(context)) throw bad();
  if (Object.keys(context).some((k) => !["path", "recordType", "recordId"].includes(k))) throw bad();
  const { path, recordType, recordId } = context;
  if (path !== undefined && (typeof path !== "string" || !PATH.test(path))) throw bad();
  if (recordType !== undefined && recordType !== null && !Object.hasOwn(RECORDS, recordType)) throw bad();
  if (recordId !== undefined && recordId !== null && (typeof recordId !== "string" || !recordId || recordId.length > 100)) throw bad();
  return { path: path ?? null, recordType: recordType ?? null, recordId: recordId ?? null };
}

export async function resolveScreenContext(raw, { tenantId, access }) {
  const ctx = validateContext(raw);
  if (!ctx) return null;
  const sections = new Set(access?.sections ?? []);
  const module = ctx.path?.split("/")[1] || null;
  const out = { page: ctx.path, module: module && sections.has(module) ? module : null };
  const spec = ctx.recordType ? RECORDS[ctx.recordType] : null;
  if (spec && ctx.recordId && sections.has(spec.section)) {
    const row = await prisma[spec.model].findFirst({
      where: { id: ctx.recordId, tenantId },
      select: { id: true, [spec.label]: true },
    });
    if (row) out.record = { type: ctx.recordType, id: row.id, label: String(row[spec.label] ?? "").slice(0, 120) };
  }
  return out;
}
