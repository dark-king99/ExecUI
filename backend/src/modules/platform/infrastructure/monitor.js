/** Starts and stops this copy's reporting-in, the minute checks and the daily backup. */
import { scheduleJob } from "../../../lib/jobs.js";
import { log } from "../../../lib/logger.js";
import { runChecks, reportIn } from "./checks.js";
import { backupAndVerify } from "./backups.js";

let stops = null;
const beat = () => reportIn().catch((e) => log.warn("report_in_failed", { error: e.message }));

export function startInfrastructureMonitor() {
  if (stops) return;
  beat();
  const timer = setInterval(beat, 15_000);
  timer.unref?.();
  stops = [
    () => clearInterval(timer),
    scheduleJob("infrastructure_checks", () => runChecks(), { everyMs: 60_000, firstMs: 30_000 }),
    scheduleJob("backup_daily", backupAndVerify, { everyMs: 86_400_000, firstMs: 5 * 60_000 }),
  ];
}
export function stopInfrastructureMonitor() {
  stops?.forEach((stop) => stop());
  stops = null;
}
