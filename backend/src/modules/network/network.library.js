/**
 * What the team writes down about the network, one page ExecUI keeps up to date
 * itself from the inventory, and the policy checks. Every check is worked out
 * from stored data when it's asked for, and names what doesn't meet it.
 */
import prisma from "../../config/database.js";
import { NotFoundError, ValidationError } from "../../lib/errors.js";
import { listServices } from "./network.watch.js";

const DAY = 86_400_000;
export const DOC_CATEGORIES = ["Runbook", "Contacts", "Suppliers", "Guide", "Other"];

// ── Documents ────────────────────────────────────────────────────────────────
async function inventoryPage(tenantId) {
  const [devices, links, settings, collectors, connections] = await Promise.all([
    prisma.networkDevice.findMany({ where: { tenantId }, orderBy: [{ device_type: "asc" }, { hostname: "asc" }], take: 500, select: { hostname: true, ip_address: true, device_type: true, vendor: true, status: true, region: true } }),
    prisma.networkLink.count({ where: { tenantId } }),
    prisma.networkSettings.findUnique({ where: { tenantId }, select: { subnets: true } }),
    prisma.networkCollector.findMany({ where: { tenantId, revokedAt: null }, select: { name: true, hostname: true, lastSeenAt: true } }),
    prisma.networkConnection.findMany({ where: { tenantId } }),
  ]);
  if (!devices.length && !connections.length && !collectors.length) return null;
  const types = [...new Set(devices.map((d) => d.device_type))];
  const parts = [
    ["Internet connections", connections.map((c) => [c.name ?? c.provider, c.provider !== c.name ? c.provider : null, c.status].filter(Boolean).join(", "))],
    ["Subnets", settings?.subnets ?? []],
    ["Collectors", collectors.map((c) => `${c.name}${c.hostname ? ` on ${c.hostname}` : ""}`)],
    ...types.map((t) => [`${t.replace(/^./, (x) => x.toUpperCase())} (${devices.filter((d) => d.device_type === t).length})`, devices.filter((d) => d.device_type === t).map((d) => [d.hostname, d.ip_address, d.vendor, d.region, d.status].filter(Boolean).join(", "))]),
    ["Connections between devices", links ? [`${links} known. See the network map.`] : []],
  ].filter(([, lines]) => lines.length);
  return { id: "inventory", title: "Your network today", category: "Generated", generated: true, updatedAt: new Date(), author: null, body: parts.map(([h, lines]) => `${h}\n${lines.map((l) => `- ${l}`).join("\n")}`).join("\n\n") };
}

async function withAuthors(rows) {
  const ids = [...new Set(rows.map((r) => r.updatedById).filter(Boolean))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }) : [];
  return rows.map(({ tenantId: _t, updatedById, ...r }) => { const u = people.find((p) => p.id === updatedById); return { ...r, generated: false, author: u ? `${u.firstName} ${u.lastName}`.trim() : null }; });
}

export async function listDocs(tenantId) {
  const [page, rows] = await Promise.all([inventoryPage(tenantId), prisma.networkDoc.findMany({ where: { tenantId }, orderBy: { updatedAt: "desc" }, take: 500 })]);
  return { categories: DOC_CATEGORIES, docs: [...(page ? [page] : []), ...await withAuthors(rows)] };
}

function clean(body, partial) {
  const out = {};
  if (!partial || body.title !== undefined) {
    out.title = String(body.title ?? "").trim().slice(0, 160);
    if (!out.title) throw new ValidationError("Give the document a title");
  }
  if (!partial || body.body !== undefined) {
    out.body = String(body.body ?? "").trim();
    if (!out.body) throw new ValidationError("Write something in the document");
    if (out.body.length > 50_000) throw new ValidationError("A document can hold up to 50,000 characters");
  }
  if (body.category !== undefined) out.category = DOC_CATEGORIES.includes(body.category) ? body.category : "Other";
  return out;
}
const loadDoc = async (tenantId, id) => {
  const d = await prisma.networkDoc.findFirst({ where: { id: String(id), tenantId } });
  if (!d) throw new NotFoundError("Document not found");
  return d;
};
export const createDoc = async (tenantId, userId, body = {}) => (await withAuthors([await prisma.networkDoc.create({ data: { ...clean(body), tenantId, updatedById: userId } })]))[0];
export async function updateDoc(tenantId, userId, id, body = {}) {
  const d = await loadDoc(tenantId, id);
  return (await withAuthors([await prisma.networkDoc.update({ where: { id: d.id }, data: { ...clean(body, true), updatedById: userId } })]))[0];
}
export async function deleteDoc(tenantId, id) {
  const d = await loadDoc(tenantId, id);
  await prisma.networkDoc.delete({ where: { id: d.id } });
  return { deleted: true };
}

// ── Policies ─────────────────────────────────────────────────────────────────
/** pass: everything meets it. fail: `items` don't. none: nothing to check yet. */
const policy = (id, name, description, path, total, items) => ({ id, name, description, path, total, items: items.slice(0, 50), failing: items.length, status: !total ? "none" : items.length ? "fail" : "pass" });

export async function listPolicies(tenantId) {
  const ago = (days) => new Date(Date.now() - days * DAY);
  const [devices, collectors, settings, alerts, incidents, backups, chat, services] = await Promise.all([
    prisma.networkDevice.findMany({ where: { tenantId }, select: { id: true, hostname: true, ip_address: true, device_type: true, source: true, status: true, lastSeenAt: true } }),
    prisma.networkCollector.findMany({ where: { tenantId, revokedAt: null }, select: { name: true, lastSeenAt: true } }),
    prisma.networkSettings.findUnique({ where: { tenantId }, select: { snmpVersion: true, snmpCommunityCipher: true, snmpV3User: true, alertEmail: true } }),
    prisma.networkAlert.findMany({ where: { tenantId, severity: "critical", status: { not: "resolved" } }, select: { title: true, status: true, createdAt: true } }),
    prisma.networkIncident.findMany({ where: { tenantId, status: { notIn: ["resolved", "closed"] } }, select: { title: true, createdAt: true } }),
    prisma.networkConfigBackup.findMany({ where: { tenantId }, distinct: ["deviceId"], select: { deviceId: true } }),
    prisma.chatRoute.count({ where: { tenantId, category: "network_alerts", enabled: true } }),
    listServices(tenantId),
  ]);
  const name = (d) => `${d.hostname} (${d.ip_address})`;
  const measured = devices.filter((d) => d.source !== "manual");
  const core = measured.filter((d) => ["router", "switch", "firewall"].includes(d.device_type));
  const saved = new Set(backups.map((b) => b.deviceId));
  const watched = services.filter((s) => s.enabled);
  const snmp = !!(settings?.snmpCommunityCipher || settings?.snmpV3User);
  return [
    policy("collector", "Collectors are reporting", "Every collector checked in during the last 15 minutes.", "/network/config/settings", collectors.length, collectors.filter((c) => !c.lastSeenAt || c.lastSeenAt < ago(1 / 96)).map((c) => c.name)),
    policy("answering", "Devices are answering", "Every monitored device answered in the last 24 hours.", "/network/inventory", measured.length, measured.filter((d) => d.status === "down" || !d.lastSeenAt || d.lastSeenAt < ago(1)).map(name)),
    policy("backup", "Configurations are backed up", "Every router, switch and firewall has a saved configuration.", "/network/config/settings", core.length, core.filter((d) => !saved.has(d.id)).map(name)),
    policy("snmp", "Monitoring traffic is encrypted", "Devices are read with SNMP v3. Older versions send the password in the clear.", "/network/config/settings", snmp ? 1 : 0, snmp && settings.snmpVersion !== "v3" ? [`Set to SNMP ${settings.snmpVersion}`] : []),
    policy("alerts", "Critical alerts are picked up", "No critical alert has waited more than a day without someone acknowledging it.", "/network/alerts", collectors.length + watched.length + alerts.length, alerts.filter((a) => a.status === "open" && a.createdAt < ago(1)).map((a) => a.title)),
    policy("told", "Someone is told about alerts", "Alerts go to an email address, or to a Slack or Teams channel.", "/network/config/settings", collectors.length + watched.length, settings?.alertEmail || chat ? [] : ["No email address or channel is set"]),
    policy("incidents", "Incidents are closed in a week", "No incident has been open for more than seven days.", "/network/alerts/incidents", incidents.length, incidents.filter((i) => i.createdAt < ago(7)).map((i) => i.title)),
    policy("targets", "Services meet their target", "Every watched service reached its availability target over 30 days.", "/network/performance/health", watched.filter((s) => s.checks).length, watched.filter((s) => s.availability != null && s.availability < s.target).map((s) => `${s.name}: ${s.availability}% against ${s.target}%`)),
    policy("certificates", "Certificates are current", "No certificate expires within 21 days.", "/network/performance/health", watched.filter((s) => s.certExpiresAt).length, watched.filter((s) => s.certExpiresAt && s.certExpiresAt < ago(-21)).map((s) => `${s.name}: ${s.certExpiresAt.toISOString().slice(0, 10)}`)),
  ];
}
