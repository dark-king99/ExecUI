/**
 * ExecAI background upkeep, once a minute:
 *   - expire pending ExecAI approvals past their deadline (they never run);
 *   - pick up approved operations still "queued" — the approval was recorded
 *     but the process stopped before it ran — and run them (each claim is
 *     atomic, and the ledger's idempotency key makes a second run impossible);
 *   - fail operations stuck "executing" for 15 minutes. These are NOT retried:
 *     the action may have partly happened, so a person checks first.
 */
import { jobFailed } from "../../lib/analytics.js";
import prisma from "../../config/database.js";
import { log } from "../../lib/logger.js";
import { runUnscoped } from "../../lib/tenantContext.js";
import { expire } from "./approvals.js";
import { executeApproved } from "./engine.js";

const EVERY_MS = 60_000;
const STUCK_MS = 15 * 60_000;
const RETRY_AFTER_MS = 60_000;
let timer = null;

export async function sweep(now = new Date()) {
  return runUnscoped(async () => {
    const stale = await prisma.approvalRequest.findMany({
      where: { kind: "execai", status: "pending", expiresAt: { lte: now } }, take: 100,
    });
    for (const r of stale) await expire(r);

    const queued = await prisma.approvalRequest.findMany({
      where: { kind: "execai", status: "approved", executionStatus: "queued", decidedAt: { lte: new Date(now.getTime() - RETRY_AFTER_MS) } },
      select: { id: true }, take: 25,
    });
    for (const { id } of queued) {
      await executeApproved(id).catch((e) => log.error("execai_retry_failed", { approvalId: id, error: e.message }));
    }

    const stuck = await prisma.approvalRequest.updateMany({
      where: { kind: "execai", executionStatus: "executing", updatedAt: { lte: new Date(now.getTime() - STUCK_MS) } },
      data: { executionStatus: "failed", executionError: "Interrupted while running. It may have partly happened, so it wasn't retried automatically — check the record." },
    });
    return { expired: stale.length, retried: queued.length, stuck: stuck.count };
  });
}

export function startExecAiWorker() {
  if (timer || process.env.NODE_ENV === "test") return;
  timer = setInterval(() => sweep().catch(jobFailed("execai_sweep")), EVERY_MS);
  timer.unref?.();
}

export function stopExecAiWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}
