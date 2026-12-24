/**
 * SUL TECH staff only: whether each part of the platform is working, which
 * copies of the application are running, background jobs, backups and events.
 * The API decides who may see this; hiding the link is only presentation.
 */
import { useState } from "react";
import { Activity, Archive, Clock, Server, ScrollText, RefreshCw } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import { Card, CardBody, CardHeader } from "../../components/ui/Card";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import DataTable from "../../components/ui/DataTable";
import StatusBadge from "../../components/ui/StatusBadge";
import useAction from "../../hooks/useAction";
import { useApi } from "../../hooks/useApi";
import { infrastructure } from "../../services/api";

const PARTS = [
  ["app", "Application"], ["database", "Database"], ["replication", "Database standby"],
  ["files", "Uploaded files"], ["backups", "Backups"], ["redis", "Redis"],
];
const STATUS = {
  ok: ["Working", "success"], warning: ["Needs attention", "warning"], critical: ["Problem", "danger"], off: ["Not set up", "neutral"],
};
const JOBS = {
  backup_daily: "Daily backup", backup_now: "Backup on request", backup_verify_now: "Restore test on request",
  connection_sync: "Connected accounts sync", contract_sweep: "Contract reminders", data_retention: "Data retention",
  execai_sweep: "ExecAI approvals", helpdesk_sweep: "Helpdesk cleanup", hr_sweep: "Leave year rollover",
  infrastructure_checks: "Infrastructure checks", network_housekeeping: "Network housekeeping",
  platform_daily: "Platform totals", tenant_purge: "Scheduled organization deletions",
};
const TESTED = { restored: ["Restored and checked", "success"], readable: ["Opens, not restored", "warning"], failed: ["Failed", "danger"] };

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");
const size = (n) => (n == null ? "—" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const button = "inline-flex items-center gap-2 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-sm px-3.5 py-2 rounded-lg hover:border-slate-400 disabled:opacity-50 disabled:cursor-not-allowed transition";
const Empty = ({ children }) => <p className="text-sm text-slate-500 dark:text-slate-400">{children}</p>;

const copyColumns = [
  { key: "name", label: "Copy" }, { key: "region", label: "Region" }, { key: "release", label: "Release" },
  { key: "started", label: "Started" }, { key: "seen", label: "Last reported" },
  { key: "state", label: "Status", render: ([label, tone]) => <StatusBadge label={label} variant={tone} dot /> },
];
const jobColumns = [
  { key: "job", label: "Job" }, { key: "ok", label: "Last finished" }, { key: "due", label: "Next due" },
  { key: "state", label: "Status", render: ([label, tone]) => <StatusBadge label={label} variant={tone} dot /> },
  { key: "error", label: "Last error" },
];
const backupColumns = [
  { key: "at", label: "Started" }, { key: "size", label: "Size" }, { key: "files", label: "New files copied" },
  { key: "state", label: "Backup", render: ([label, tone]) => <StatusBadge label={label} variant={tone} dot /> },
  { key: "tested", label: "Restore test", render: (v) => (v ? <StatusBadge label={v[0]} variant={v[1]} dot /> : "Not yet") },
  { key: "note", label: "Details" },
];
const eventColumns = [
  { key: "at", label: "Time" },
  { key: "tone", label: "Level", render: ([label, tone]) => <StatusBadge label={label} variant={tone} dot /> },
  { key: "message", label: "What happened" },
];

const jobState = (j, now) => {
  if (j.owner && new Date(j.expiresAt).getTime() > now) return ["Running", "info"];
  if (j.owner) return ["Interrupted", "warning"];
  return j.lastError ? ["Failed", "danger"] : ["Idle", "neutral"];
};
const copyState = (c) => {
  if (c.status === "stopped") return ["Stopped", "neutral"];
  if (!c.alive) return ["Not responding", "danger"];
  return c.status === "draining" ? ["Stopping", "warning"] : ["Running", "success"];
};

export default function Infrastructure() {
  const { data, loading, error, refetch } = useApi(() => infrastructure.get(), [], { pollingInterval: 20_000 });
  const { run, busy } = useAction();
  const [asking, setAsking] = useState(null);

  const act = async (action, message) => {
    await run(() => infrastructure.act(action), message);
    setAsking(null);
    refetch?.();
  };

  const checks = Object.fromEntries((data?.checks ?? []).map((c) => [c.key, c]));
  const now = data ? Math.max(0, ...(data.checks ?? []).map((c) => new Date(c.checkedAt).getTime())) : 0;
  const canBackUp = data?.canAct && !data.backupsMissing.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Infrastructure"
        subtitle={now ? `Last checked ${when(now)}. Checks run every minute.` : "Whether ExecUI's servers, database, files and backups are working"}
        actions={
          <button type="button" className={button} disabled={busy || !data?.canAct} onClick={() => act("check", "Checks finished")}>
            <RefreshCw size={15} /> Check now
          </button>
        }
      />

      {error && <div role="alert" className="p-3 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-400 text-sm">{error}</div>}
      {data && !data.canAct && (
        <div className="p-3 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-600 dark:text-slate-300">
          You can look, but the controls need two-factor sign-in. Turn it on in Account → Security.
        </div>
      )}
      {loading && !data && <div className="h-40 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />}

      {data && (
        <>
          <Card>
            <CardHeader title="Status" icon={Activity} subtitle={data.alertsTo ? "Changes are emailed to the alert addresses" : "No alert address is set, so changes are only shown here"} />
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {PARTS.map(([key, label]) => {
                const c = checks[key];
                const [text, tone] = STATUS[c?.status] ?? ["Not checked yet", "neutral"];
                return (
                  <li key={key} className="px-5 py-3.5 grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr_auto] sm:items-center">
                    <span className="text-sm font-medium text-slate-900 dark:text-white">{label}</span>
                    <span className="text-sm text-slate-600 dark:text-slate-300">{c?.detail ?? "Waiting for the first check"}</span>
                    <span><StatusBadge label={text} variant={tone} dot /></span>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card>
            <CardHeader title="Running copies of the application" icon={Server} />
            <CardBody>
              {data.copies.length ? (
                <DataTable columns={copyColumns} data={data.copies.map((c) => ({
                  id: c.id, name: `${c.id.slice(0, 8)}${c.thisOne ? " (answered this page)" : ""}`, region: c.region ?? "—", release: c.release ?? "—",
                  started: when(c.startedAt), seen: when(c.lastSeenAt), state: copyState(c),
                }))} />
              ) : <Empty>No copy has reported in during the last hour.</Empty>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Backups" icon={Archive}
              subtitle={data.restoreTest ? "Each one is restored into a separate test database and compared" : "Each one is opened and checked. Set up a test database to have them restored too"}
            />
            <CardBody>
              <div className="mb-4 flex flex-wrap gap-2">
                <button type="button" className={button} disabled={!canBackUp || busy} onClick={() => setAsking("backup")}>Back up now</button>
                <button type="button" className={button} disabled={!canBackUp || busy} onClick={() => setAsking("verify-backup")}>Test latest</button>
              </div>
              {data.backupsMissing.length > 0 && (
                <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">
                  Backups aren&apos;t set up on this server. Missing settings: {data.backupsMissing.join(", ")}.
                </p>
              )}
              {data.backups.length ? (
                <DataTable columns={backupColumns} data={data.backups.map((b) => ({
                  id: b.id, at: when(b.startedAt), size: size(b.sizeBytes), files: b.filesCopied ?? "—",
                  state: { ok: ["Saved", "success"], failed: ["Failed", "danger"], running: ["Running", "info"] }[b.status] ?? [b.status, "neutral"],
                  tested: TESTED[b.verification], note: b.error ?? b.verifyDetail ?? "—",
                }))} />
              ) : <Empty>No backup has been made yet.</Empty>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Background jobs" icon={Clock} subtitle="Each runs on one copy of the application at a time" />
            <CardBody>
              {data.jobs.length ? (
                <DataTable columns={jobColumns} data={data.jobs.map((j) => ({
                  id: j.name, job: JOBS[j.name] ?? j.name, ok: when(j.lastOkAt), due: when(j.nextDueAt), state: jobState(j, now), error: j.lastError ?? "—",
                }))} />
              ) : <Empty>No job has run yet.</Empty>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Events" icon={ScrollText} subtitle="Kept for 180 days" />
            <CardBody>
              {data.events.length ? (
                <DataTable columns={eventColumns} data={data.events.map((e) => ({
                  id: e.id, at: when(e.createdAt), message: e.message,
                  tone: { info: ["Info", "neutral"], warning: ["Warning", "warning"], critical: ["Critical", "danger"] }[e.severity] ?? [e.severity, "neutral"],
                }))} />
              ) : <Empty>Nothing has happened yet.</Empty>}
            </CardBody>
          </Card>

          <Empty>
            Database failover is automatic within the database cluster and can&apos;t be started from this page. The manual steps are in the disaster recovery runbook.
          </Empty>
        </>
      )}

      {asking && (
        <ConfirmDialog
          title={asking === "backup" ? "Back up now?" : "Test the latest backup?"}
          confirmLabel={asking === "backup" ? "Back up" : "Start test"}
          danger={false}
          onClose={() => setAsking(null)}
          onConfirm={() => act(asking, asking === "backup" ? "Backup started. It appears in the list when it finishes." : "Test started. The result appears in the list.")}
        >
          <p>{asking === "backup"
            ? "This exports the whole database, encrypts it and stores it at the backup provider. ExecUI stays available."
            : data?.restoreTest
              ? "This restores the latest backup into a new, empty test database, compares it and deletes that database. Production isn't touched."
              : "This downloads the latest backup, decrypts it and checks its contents. Production isn't touched."}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
