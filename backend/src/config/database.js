import "dotenv/config";
import { PrismaClient, Prisma } from "@prisma/client";
import { currentTenantId, isUnscoped } from "../lib/tenantContext.js";

import { FailoverPool } from "../lib/dbPool.js";
import { PrismaPg } from "@prisma/adapter-pg";

import { emitDomainEvent } from "../lib/domainEvents.js";
import { RESOURCES } from "../modules/api/api.resources.js";
// TENANT_MODELS: models that carry a tenantId column — computed from the runtime
// schema so the isolation guard can never drift from the models themselves.
import { TENANT_MODELS, READS, modelsRead, modelsWritten } from "../lib/cacheDeps.js";
import { inTransaction, isRecording, noteRead, noteWrite, skipCache } from "../lib/cache.js";

// One connection serves one query at a time, so the size of the pool is how many
// queries can run at once. Keep (servers × DB_POOL_MAX) under the database's own
// connection limit, which is usually 100.
export const pool = new FailoverPool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DB_POOL_MAX) || 20,
  idleTimeoutMillis: 30_000,
  failoverWaitMs: Number(process.env.DB_FAILOVER_WAIT_MS) || 10_000,
});
const adapter = new PrismaPg(pool);
const scope = () => (isUnscoped() ? undefined : currentTenantId());
const withTenant = (where, tenantId) => ({ ...(where ?? {}), tenantId });
const delegateName = (model) => model[0].toLowerCase() + model.slice(1);

// The un-extended client: findUnique rewrites call findFirst here so they don't
// recurse back through the extension.
const basePrisma = new PrismaClient({
  adapter,
  log: process.env.LOG_LEVEL === "debug" ? ["warn", "error"] : ["error"],
});

/**
 * Multi-tenant isolation guard (Prisma client extension).
 *
 * While a request's tenant context is active (set by authenticate), the
 * caller's tenantId is injected into EVERY query on a tenant-scoped model:
 *   • reads / updates / deletes → forced into the `where` filter
 *   • findUnique                → rewritten to findFirst so the filter can apply
 *   • create / createMany / upsert → forced into the created `data`
 * A cross-tenant id then matches nothing (P2025 on writes, null on reads), so
 * cross-tenant access is impossible by construction — every one of the ~450
 * routes is covered, and new code is safe automatically.
 *
 * No active context (login, signup, payment webhook) or an explicit runUnscoped
 * block ⇒ no injection, so system flows are unaffected.
 */
const inject = (op) => async ({ model, args, query }) => {
  const tenantId = scope();
  if (!tenantId || !TENANT_MODELS.has(model)) return query(args);

  switch (op) {
    case "where":
      return query({ ...args, where: withTenant(args.where, tenantId) });
    case "create":
      return query({ ...args, data: { ...(args.data ?? {}), tenantId } });
    case "createMany": {
      const data = Array.isArray(args.data) ? args.data : [args.data];
      return query({ ...args, data: data.map((d) => ({ ...d, tenantId })) });
    }
    case "upsert":
      return query({
        ...args,
        where: withTenant(args.where, tenantId),
        create: { ...(args.create ?? {}), tenantId },
      });
    default:
      return query(args);
  }
};

const tenantGuard = Prisma.defineExtension({
  name: "tenant-guard",
  query: {
    $allModels: {
      findFirst:        inject("where"),
      findFirstOrThrow: inject("where"),
      findMany:         inject("where"),
      count:            inject("where"),
      aggregate:        inject("where"),
      groupBy:          inject("where"),
      update:           inject("where"),
      updateMany:       inject("where"),
      delete:           inject("where"),
      deleteMany:       inject("where"),
      create:           inject("create"),
      createMany:       inject("createMany"),
      upsert:           inject("upsert"),
      // findUnique's where is unique-only; run it as findFirst with the filter.
      async findUnique({ model, args, query }) {
        const tenantId = scope();
        if (!tenantId || !TENANT_MODELS.has(model)) return query(args);
        return basePrisma[delegateName(model)].findFirst({ ...args, where: withTenant(args.where, tenantId) });
      },
      async findUniqueOrThrow({ model, args, query }) {
        const tenantId = scope();
        if (!tenantId || !TENANT_MODELS.has(model)) return query(args);
        return basePrisma[delegateName(model)].findFirstOrThrow({ ...args, where: withTenant(args.where, tenantId) });
      },
    },
  },
});

/**
 * Domain-event capture (what triggers workflow automation).
 *
 * Watching writes here — rather than in a route — means an event fires however
 * the change was made: through the app's own UI, through ExecAI, or by a
 * background job. That's what makes "notify me when a deal closes" dependable.
 *
 * Only models in the resource registry are watched, and emission is
 * fire-and-forget: a failing automation can never roll back a database write.
 * `updateMany`/`deleteMany` are deliberately not covered — they return counts,
 * not records, so there is no record for a rule to evaluate.
 */
const delegateOf = (model) => model[0].toLowerCase() + model.slice(1);
const EVENT_MODELS = new Map(
  Object.values(RESOURCES).map((r) => [r.model, r.id]),
);

const eventEmitter = Prisma.defineExtension({
  name: "domain-events",
  query: {
    $allModels: {
      async create({ model, args, query }) {
        const result = await query(args);
        publish(model, "created", result);
        return result;
      },
      async update({ model, args, query }) {
        const result = await query(args);
        publish(model, "updated", result);
        return result;
      },
      async delete({ model, args, query }) {
        const result = await query(args);
        publish(model, "deleted", result);
        return result;
      },
    },
  },
});

function publish(model, action, record) {
  try {
    const resource = EVENT_MODELS.get(delegateOf(model));
    if (!resource || !record) return;
    const tenantId = record.tenantId || currentTenantId();
    if (!tenantId) return;
    emitDomainEvent({ tenantId, resource, action, type: `${resource}.${action}`, record });
  } catch {
    /* never disturb the write */
  }
}

/**
 * Tell the cache (lib/cache.js) which tables every query reads or changes. This
 * is what lets cached answers be dropped the moment their data changes, however
 * the change was made. First in the chain, so it also sees the findUnique calls
 * the guard below rewrites.
 */
const text = (v) => (typeof v === "string" ? v : undefined);
const tenantOf = (args) => scope()
  ?? text(args?.where?.tenantId) ?? text(args?.data?.tenantId) ?? text(args?.create?.tenantId);

const cacheTracker = Prisma.defineExtension({
  name: "cache-tracker",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (READS.has(operation)) {
          if (!isRecording()) return query(args);
          noteRead(modelsRead(model, args), tenantOf(args), TENANT_MODELS.has(model));
          // A caller may swallow the error and answer with placeholders.
          try { return await query(args); }
          catch (err) { skipCache(); throw err; }
        }
        skipCache();
        let result;
        try {
          result = await query(args);
          return result;
        } finally {
          // Background jobs sweep often and usually change nothing.
          if (result?.count !== 0 || typeof result?.id === "string") {
            const models = [...modelsWritten(model, operation, args)];
            const tenantId = tenantOf(args) ?? text(result?.tenantId);
            await noteWrite(tenantId, models.filter((m) => TENANT_MODELS.has(m)));
            await noteWrite(undefined, models.filter((m) => !TENANT_MODELS.has(m)));
          }
        }
      },
    },
    // Raw SQL names no tables. Code that writes with it must call noteWrite.
    $queryRaw({ args, query }) { skipCache(); return query(args); },
    $queryRawUnsafe({ args, query }) { skipCache(); return query(args); },
    $executeRaw({ args, query }) { skipCache(); return query(args); },
    $executeRawUnsafe({ args, query }) { skipCache(); return query(args); },
  },
});

const extended = basePrisma.$extends(cacheTracker).$extends(tenantGuard).$extends(eventEmitter);

// Changes made in a transaction are announced to the cache when it has finished.
const prisma = new Proxy(extended, {
  get(target, prop) {
    if (prop === "$transaction") return (...args) => inTransaction(() => target.$transaction(...args));
    return Reflect.get(target, prop, target);
  },
});

export default prisma;
