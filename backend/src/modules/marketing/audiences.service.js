/**
 * Audiences with real membership. Dynamic audiences are rule trees (see
 * segments.js); static audiences have explicit members. Sizes shown anywhere
 * come from counting contacts, never from a typed-in number.
 */
import prisma from "../../config/database.js";
import { audienceWhere, compile, previewAudience, sendableWhere } from "./segments.js";
import { toCsv } from "../../lib/csv.js";
import { NotFoundError, ValidationError } from "../../lib/errors.js";
import { suppressedSet } from "./foundation.js";

const err = (message, status = 400) => Object.assign(new Error(message), { status });

async function load(tenantId, id) {
  const a = await prisma.marketingAudience.findFirst({ where: { id: String(id), tenantId } });
  if (!a) throw err("Audience not found", 404);
  return a;
}

export async function setDefinition(tenantId, id, { kind, definition }) {
  const a = await load(tenantId, id);
  const k = kind ?? a.kind;
  if (!["static", "dynamic"].includes(k)) throw err("Audience kind must be static or dynamic");
  if (k === "dynamic") await compile(definition, tenantId, { seen: new Set([a.id]) }); // validates, throws with the reason
  return prisma.marketingAudience.update({ where: { id: a.id }, data: { kind: k, definition: k === "dynamic" ? definition : null } });
}

export async function preview(tenantId, id) {
  const a = await load(tenantId, id);
  const p = await previewAudience(tenantId, a, await suppressedSet(tenantId));
  await prisma.marketingAudience.update({ where: { id: a.id }, data: { size: p.members, lastCountAt: new Date() } });
  return { ...p, kind: a.kind };
}

export async function addMembers(tenantId, id, contactIds) {
  const a = await load(tenantId, id);
  if (a.kind !== "static") throw err("Only a static audience has hand-picked members; change a dynamic audience's rules instead", 409);
  const ids = [...new Set((Array.isArray(contactIds) ? contactIds : []).map(String))].slice(0, 5000);
  const valid = await prisma.contact.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true } });
  const r = await prisma.marketingAudienceMember.createMany({ data: valid.map((c) => ({ tenantId, audienceId: a.id, contactId: c.id })), skipDuplicates: true });
  return { added: r.count, ignored: ids.length - valid.length };
}

export async function removeMember(tenantId, id, contactId) {
  const a = await load(tenantId, id);
  await prisma.marketingAudienceMember.deleteMany({ where: { audienceId: a.id, contactId: String(contactId) } });
  return { removed: true };
}

// ── Lists ────────────────────────────────────────────────────────────────────
/** Every audience, counted now. `state` says whether it can be used yet. */
export async function list(tenantId, params = {}) {
  const rows = await prisma.marketingAudience.findMany({ where: { tenantId, ...(params.type && params.type !== "all" ? { type: String(params.type) } : {}) }, orderBy: { createdAt: "desc" } });
  const out = [];
  for (let i = 0; i < rows.length; i += 10) {
    out.push(...await Promise.all(rows.slice(i, i + 10).map(async (a) => {
      // A rule can point at an audience that was deleted since; the rest still list.
      const size = await audienceWhere(a, tenantId).then((w) => prisma.contact.count({ where: { AND: [{ tenantId }, w] } })).catch(() => null);
      return { ...a, size: size ?? 0, state: size == null ? "broken" : a.kind === "dynamic" && !a.definition ? "needs rules" : size ? "ready" : "empty" };
    })));
  }
  return out;
}

export async function create(tenantId, data = {}) {
  const name = String(data.name ?? "").trim().slice(0, 160);
  if (!name) throw new ValidationError("Give the audience a name");
  return prisma.marketingAudience.create({
    data: {
      tenantId, name, type: String(data.type || "behavioral").slice(0, 40), kind: data.kind === "static" ? "static" : "dynamic",
      // Size is counted from members or rules, never typed in.
      size: 0, description: String(data.description ?? "").trim().slice(0, 500) || null, status: "draft",
    },
  });
}

/** Which campaigns and journeys go to each audience. */
async function uses(tenantId) {
  const [campaigns, journeys] = await Promise.all([
    prisma.marketingCampaign.findMany({ where: { tenantId, audienceId: { not: null } }, select: { id: true, name: true, status: true, audienceId: true } }),
    prisma.marketingJourney.findMany({ where: { tenantId, triggerType: "audience", status: { not: "archived" } }, select: { id: true, name: true, status: true, triggerKey: true } }),
  ]);
  return (id) => [
    ...campaigns.filter((c) => c.audienceId === id).map((c) => ({ kind: "Email campaign", name: c.name, status: c.status, path: "/marketing/engagement/email" })),
    ...journeys.filter((j) => j.triggerKey === id).map((j) => ({ kind: "Automation", name: j.name, status: j.status, path: "/marketing/engagement/automation" })),
  ];
}

export async function activation(tenantId) {
  const [rows, usedBy, suppressed] = await Promise.all([list(tenantId), uses(tenantId), suppressedSet(tenantId)]);
  return Promise.all(rows.map(async (a) => ({
    id: a.id, name: a.name, size: a.size, state: a.state, usedBy: usedBy(a.id),
    sendable: a.state === "ready" ? await sendableWhere(a, tenantId, suppressed).then((where) => prisma.contact.count({ where })) : 0,
  })));
}

/** What the people in each audience have bought: won deals in the CRM. */
export async function commerce(tenantId) {
  return Promise.all((await list(tenantId)).map(async (a) => {
    const people = { AND: [{ tenantId }, a.state === "broken" ? { id: { in: [] } } : await audienceWhere(a, tenantId)] };
    const [buyers, won] = await Promise.all([
      prisma.contact.count({ where: { AND: [people, { opportunities: { some: { status: "won" } } }] } }),
      prisma.crmOpportunity.aggregate({ where: { tenantId, status: "won", contact: people }, _sum: { value: true }, _count: { _all: true } }),
    ]);
    return { id: a.id, name: a.name, description: a.description, size: a.size, state: a.state, buyers, orders: won._count._all, revenue: won._sum.value ?? 0 };
  }));
}

export async function members(tenantId, id) {
  const a = await load(tenantId, id);
  if (a.kind !== "static") throw new ValidationError("A rule-based audience has no hand-picked members");
  return prisma.contact.findMany({ where: { tenantId, audienceMembers: { some: { audienceId: a.id } } }, orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true, email: true } });
}

export async function remove(tenantId, id) {
  const a = await load(tenantId, id);
  const [used] = (await uses(tenantId))(a.id).filter((u) => ["scheduled", "running", "active", "paused"].includes(u.status));
  if (used) throw err(`${used.kind} "${used.name}" still uses this audience`, 409);
  const others = await prisma.marketingAudience.findMany({ where: { tenantId, id: { not: a.id } }, select: { name: true, definition: true } });
  const link = others.find((o) => JSON.stringify(o.definition ?? null).includes(`"${a.id}"`));
  if (link) throw err(`The rules of "${link.name}" refer to this audience`, 409);
  await prisma.marketingAudience.delete({ where: { id: a.id } });
  return { deleted: true };
}

/**
 * The audience as a file, for an advertising platform's customer-list upload.
 * Only people who agreed to marketing and haven't left; the download is audited.
 */
export async function exportCsv(tenantId, userId, id) {
  const a = await prisma.marketingAudience.findFirst({ where: { id: String(id), tenantId } });
  if (!a) throw new NotFoundError("Audience not found");
  const rows = await prisma.contact.findMany({ where: await sendableWhere(a, tenantId, await suppressedSet(tenantId)), orderBy: { createdAt: "asc" }, take: 100_000, select: { email: true, phone: true, name: true, company: true } });
  await prisma.auditLog.create({ data: { tenantId, userId, action: "marketing.audience.exported", resource: "marketing", resourceId: a.id, detail: `${a.name}: ${rows.length} contacts` } });
  const split = (name) => { const [first, ...rest] = String(name ?? "").trim().split(/\s+/); return name?.includes("@") ? ["", ""] : [first ?? "", rest.join(" ")]; };
  return { name: a.name, csv: toCsv(["email", "phone", "first name", "last name", "company"], rows.map((c) => [c.email, c.phone, ...split(c.name), c.company])) };
}
