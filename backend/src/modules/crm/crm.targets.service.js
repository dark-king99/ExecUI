/**
 * Sales targets, and the figures measured against them.
 *
 * Targets are per calendar quarter (UTC): one for the team and one per rep, set
 * by whoever manages the forecast. With no target there is no attainment; the
 * screens ask for one instead of assuming a number. Without a team target, the
 * team's is the sum of the reps'.
 */
import prisma from "../../config/database.js";
import { NotFoundError, ValidationError } from "../../lib/errors.js";

export function quarter(now = new Date()) {
  const q = Math.floor(now.getUTCMonth() / 3);
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), q * 3, 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), q * 3 + 3, 1)), // exclusive
    label: `Q${q + 1} ${now.getUTCFullYear()}`,
  };
}

export async function targets(tenantId) {
  const rows = await prisma.crmSalesTarget.findMany({ where: { tenantId } });
  const byUser = Object.fromEntries(rows.filter((r) => r.scope !== "team").map((r) => [r.scope, r.amount]));
  const reps = Object.values(byUser).reduce((s, v) => s + v, 0);
  return { team: rows.find((r) => r.scope === "team")?.amount ?? (reps || null), teamSet: rows.some((r) => r.scope === "team"), byUser };
}

/** { team?, reps?: { [userId]: amount } } — null or 0 clears a target. */
export async function setTargets(tenantId, actorId, body = {}) {
  const wanted = Object.entries(body.reps ?? {});
  if (body.team !== undefined) wanted.push(["team", body.team]);
  const ids = wanted.map(([k]) => k).filter((k) => k !== "team");
  if (ids.length && (await prisma.user.count({ where: { tenantId, id: { in: ids } } })) !== new Set(ids).size) throw new NotFoundError("That person isn't in this workspace");
  for (const [, v] of wanted) if (v !== null && v !== "" && !(Number(v) >= 0 && Number(v) <= 1e12)) throw new ValidationError("A target must be a positive amount");
  await prisma.$transaction(wanted.map(([scope, v]) => (Number(v) > 0
    ? prisma.crmSalesTarget.upsert({ where: { tenantId_scope: { tenantId, scope } }, create: { tenantId, scope, amount: Number(v) }, update: { amount: Number(v) } })
    : prisma.crmSalesTarget.deleteMany({ where: { tenantId, scope } }))));
  await prisma.auditLog.create({ data: { tenantId, userId: actorId, action: "sales_targets_updated", resource: "forecast", detail: `${wanted.length} target${wanted.length === 1 ? "" : "s"} changed` } }).catch(() => {});
  return targets(tenantId);
}

/** This quarter's deals: won in it, or open and expected to close by its end (or undated). */
export async function quarterDeals(tenantId) {
  const q = quarter();
  const rows = await prisma.crmOpportunity.findMany({
    where: {
      tenantId,
      OR: [
        { status: "won", closedAt: { gte: q.start, lt: q.end } },
        { status: "active", OR: [{ expectedCloseDate: null }, { expectedCloseDate: { lt: q.end } }] },
      ],
    },
    select: { value: true, stage: true, status: true, ownerId: true },
  });
  return { q, rows };
}

const sum = (rows) => rows.reduce((s, o) => s + (o.value ?? 0), 0);

/** Won, commit (won + negotiation), best case (+ proposal) and open pipeline. */
export function rollup(rows) {
  const won = sum(rows.filter((o) => o.status === "won"));
  const at = (stage) => sum(rows.filter((o) => o.status === "active" && o.stage === stage));
  const commit = won + at("negotiation");
  return { won, commit, bestCase: commit + at("proposal"), open: sum(rows.filter((o) => o.status === "active")) };
}
export const pctOf = (value, target) => (target > 0 ? Math.round((value / target) * 100) : null);
