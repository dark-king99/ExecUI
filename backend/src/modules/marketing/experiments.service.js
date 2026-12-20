/**
 * Experiments run anywhere (a page, an ad, a subject line). People enter how
 * many saw each version and how many acted; the result is worked out from that.
 */
import prisma from "../../config/database.js";
import { NotFoundError, ValidationError } from "../../lib/errors.js";
import { compare, rate, MIN_VISITORS } from "./stats.js";

const METRICS = ["conversion_rate", "click_rate", "engagement"];
const TYPES = ["a/b", "multivariate", "split"];

const clean = (raw) => (Array.isArray(raw) ? raw : []).map((v) => ({ name: String(v?.name ?? ""), visitors: v?.visitors || 0, conversions: v?.conversions || 0 }));

/** The first version is the control; the best of the others is measured against it. */
function outcome(variants) {
  const [control, ...others] = variants;
  const best = others.filter((v) => v.visitors).sort((a, b) => b.conversions / b.visitors - a.conversions / a.visitors)[0];
  if (!control?.visitors || !best) return { lift: null, confidence: null, winner: null, verdict: "Enter visitors and conversions for each version to see a result." };
  const r = compare(control, best);
  const winner = r.decided ? (r.lift == null || r.lift > 0 ? best.name : control.name) : null;
  const verdict = winner
    ? winner === best.name ? `${best.name} beats ${control.name}.` : `${control.name} is better. Keep it.`
    : Math.min(control.visitors, best.visitors) < MIN_VISITORS
      ? `Too early to tell: each version needs at least ${MIN_VISITORS} visitors.`
      : "No clear difference yet. A result needs 95% confidence.";
  return { lift: r.lift, confidence: r.confidence, winner, verdict };
}

const shape = (e) => {
  const variants = clean(e.variants);
  return { ...e, variants: variants.map((v) => ({ ...v, rate: rate(v.conversions, v.visitors) })), ...outcome(variants) };
};

async function load(tenantId, id) {
  const e = await prisma.marketingExperiment.findFirst({ where: { id, tenantId } });
  if (!e) throw new NotFoundError("Experiment not found");
  return e;
}

function versions(raw) {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 6) throw new ValidationError("An experiment needs 2 to 6 versions");
  const list = raw.map((v) => {
    const name = String(v?.name ?? "").trim().slice(0, 80);
    if (!name) throw new ValidationError("Every version needs a name");
    const [visitors, conversions] = [v.visitors, v.conversions].map((x) => Number(x || 0));
    if (![visitors, conversions].every((n) => Number.isInteger(n) && n >= 0 && n <= 1e9)) throw new ValidationError("Visitors and conversions must be whole numbers, 0 or more");
    if (conversions > visitors) throw new ValidationError(`${name} can't have more conversions than visitors`);
    return { name, visitors, conversions };
  });
  if (new Set(list.map((v) => v.name.toLowerCase())).size !== list.length) throw new ValidationError("Give each version a different name");
  return list;
}

function fields(data, isNew) {
  const out = {};
  if (data.name !== undefined || isNew) {
    out.name = String(data.name ?? "").trim().slice(0, 160);
    if (!out.name) throw new ValidationError("Give the experiment a name");
  }
  if (data.type !== undefined) out.type = TYPES.includes(data.type) ? data.type : "a/b";
  if (data.metric !== undefined) out.metric = METRICS.includes(data.metric) ? data.metric : "conversion_rate";
  if (data.hypothesis !== undefined) out.hypothesis = String(data.hypothesis ?? "").trim().slice(0, 500) || null;
  if (data.variants !== undefined) {
    out.variants = versions(data.variants);
    const { lift, confidence } = outcome(out.variants);
    Object.assign(out, { lift, confidence });
  }
  return out;
}

export async function listExperiments(tenantId, params = {}) {
  const where = { tenantId, ...(params.status && params.status !== "all" ? { status: String(params.status) } : {}) };
  return (await prisma.marketingExperiment.findMany({ where, orderBy: { createdAt: "desc" } })).map(shape);
}
export const getExperiment = async (tenantId, id) => shape(await load(tenantId, id));

export async function createExperiment(tenantId, data = {}) {
  const variants = data.variants ?? [{ name: "Control" }, { name: "Version B" }];
  return shape(await prisma.marketingExperiment.create({ data: { ...fields({ ...data, variants }, true), status: "draft", tenantId } }));
}

export async function updateExperiment(tenantId, id, data = {}) {
  const e = await load(tenantId, id);
  if (e.status === "completed") throw new ValidationError("A finished experiment can't be changed");
  return shape(await prisma.marketingExperiment.update({ where: { id: e.id }, data: fields(data) }));
}

const MOVES = { running: ["draft", "paused"], paused: ["running"], completed: ["running", "paused"] };
export async function setExperimentStatus(tenantId, id, status) {
  const e = await load(tenantId, id);
  if (!MOVES[status]?.includes(e.status)) throw new ValidationError(`A ${e.status} experiment can't be ${status === "running" ? "started" : status === "paused" ? "paused" : "finished"}`);
  const now = outcome(clean(e.variants));
  return shape(await prisma.marketingExperiment.update({
    where: { id: e.id }, data: { status, ...(status === "completed" ? { result: now.verdict, lift: now.lift, confidence: now.confidence } : {}) },
  }));
}

export async function deleteExperiment(tenantId, id) {
  const e = await load(tenantId, id);
  await prisma.marketingExperiment.delete({ where: { id: e.id } });
  return { deleted: true };
}
