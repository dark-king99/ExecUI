/**
 * Which tables does a query touch?
 *
 * The cache (lib/cache.js) keeps an answer only while the tables behind it are
 * unchanged, so it needs the full list: a query on Deal that includes the owner
 * also depends on User, and deleting a Contact can delete rows in other tables
 * through foreign keys. When unsure, these name too many tables, never too few:
 * an extra table costs one needless reload, a missing one shows old data.
 */
import { Prisma } from "@prisma/client";
import { schemaRelations } from "./schemaRelations.js";

const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, {
  relations: new Map(m.fields.filter((f) => f.kind === "object").map((f) => [f.name, f.type])),
  scalars: new Set(m.fields.filter((f) => f.kind !== "object").map((f) => f.name)),
}]));

export const TENANT_MODELS = new Set(
  Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === "tenantId")).map((m) => m.name),
);

function walk(model, value, out) {
  if (!value || typeof value !== "object" || value instanceof Date) return;
  if (Array.isArray(value)) { for (const v of value) walk(model, v, out); return; }
  const meta = MODELS.get(model);
  for (const [key, v] of Object.entries(value)) {
    if (v === undefined || v === false) continue;
    const target = meta?.relations.get(key);
    if (target) {
      out.add(target);
      walk(target, v, out);
    } else if (key === "_count" && v === true) {
      for (const t of meta?.relations.values() ?? []) out.add(t);
    } else if (!meta?.scalars.has(key)) {
      walk(model, v, out); // where / include / select / AND / some / create …
    }
  }
}

/** Every table a read depends on. */
export function modelsRead(model, args) {
  const out = new Set([model]);
  walk(model, args, out);
  return out;
}

// parent → tables whose rows the database deletes or blanks along with it.
const dependents = new Map();
for (const r of schemaRelations()) {
  if (r.onDelete !== "Cascade" && r.onDelete !== "SetNull") continue;
  if (!dependents.has(r.target)) dependents.set(r.target, []);
  dependents.get(r.target).push(r);
}
const deleteClosure = new Map();
function affectedByDelete(model) {
  if (deleteClosure.has(model)) return deleteClosure.get(model);
  const out = new Set([model]);
  const queue = [model];
  while (queue.length) {
    for (const r of dependents.get(queue.pop()) ?? []) {
      if (out.has(r.model)) continue;
      out.add(r.model);
      if (r.onDelete === "Cascade") queue.push(r.model);
    }
  }
  // A table first reached by SetNull may also be reached by Cascade, so follow
  // every reached table's cascades once more until nothing new appears.
  for (let before = -1; before !== out.size;) {
    before = out.size;
    for (const m of [...out]) for (const r of dependents.get(m) ?? []) out.add(r.model);
  }
  deleteClosure.set(model, out);
  return out;
}

/** Every table a write may have changed. */
export function modelsWritten(model, operation, args) {
  if (operation === "delete" || operation === "deleteMany") return affectedByDelete(model);
  const out = new Set([model]);
  for (const part of [args?.data, args?.create, args?.update]) walk(model, part, out);
  // Nested `delete` / `deleteMany` inside an update cascades as well.
  if (out.size > 1 && /"(delete|deleteMany|set)":/.test(safeJson([args?.data, args?.update]))) {
    for (const m of [...out]) for (const x of affectedByDelete(m)) out.add(x);
  }
  return out;
}
const safeJson = (v) => { try { return JSON.stringify(v) ?? ""; } catch { return '"delete":'; } };

export const READS = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy",
]);
