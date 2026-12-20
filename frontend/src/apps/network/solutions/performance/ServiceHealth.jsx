import { useState } from "react";
import { Activity, AlertTriangle, HeartPulse, Pause, Pencil, Play, Plus, ShieldCheck, Trash2 } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import RowBtn from "../../../../components/ui/RowBtn";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { network } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, Modal, Field, TextInput, PrimaryBtn, GhostBtn, fmtNum, fmtDate, timeAgo } from "../../components/net-ui";

const STATE = {
  up: ["Up", "success"], down: ["Down", "danger"], "below target": ["Below target", "warning"],
  waiting: ["Waiting for first check", "neutral"], off: ["Paused", "neutral"],
};

function ServiceDialog({ service, onClose }) {
  const [f, setF] = useState({ name: service?.name ?? "", url: service?.url ?? "https://", target: service?.target ?? 99.9 });
  const { run, busy } = useAction();
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const moved = service && f.url.trim() !== service.url;
  const save = async (e) => {
    e.preventDefault();
    const data = { ...f, target: Number(f.target) };
    if (await run(() => (service ? network.serviceHealth.update(service.id, data) : network.serviceHealth.create(data)), service ? "Service saved" : "Service added. The first check is running.")) onClose();
  };
  return (
    <Modal title={service ? "Edit service" : "Add a service"} description="ExecUI requests the address every five minutes and raises an alert after two failures in a row." onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn type="button" onClick={onClose}>Cancel</GhostBtn><PrimaryBtn type="submit" form="service-form" disabled={busy}>{busy ? "Saving…" : "Save"}</PrimaryBtn></>}>
      <form id="service-form" onSubmit={save} className="space-y-4">
        <Field label="Name"><TextInput value={f.name} onChange={set("name")} placeholder="Company website" maxLength={120} required autoFocus /></Field>
        <Field label="Address (public, starting with https://)"><TextInput type="url" value={f.url} onChange={set("url")} required /></Field>
        <Field label="Availability target, in percent"><TextInput type="number" min="50" max="100" step="0.01" value={f.target} onChange={set("target")} required /></Field>
        {moved && <p className="text-xs text-amber-700 dark:text-amber-400">A new address starts a new record. The results so far are removed.</p>}
      </form>
    </Modal>
  );
}

/** One bar per day with checks, oldest first. */
function Days({ days, target }) {
  if (!days.length) return null;
  return (
    <div className="flex h-6 items-stretch gap-0.5" role="img" aria-label={`Availability on the last ${days.length} days with checks`}>
      {days.map((d) => (
        <span key={d.day} title={`${new Date(d.day).toLocaleDateString(undefined, { timeZone: "UTC" })}: ${d.availability}%`}
          className={`max-w-2 flex-1 rounded-sm ${d.availability >= target ? "bg-emerald-500/70" : d.availability >= 90 ? "bg-amber-500/70" : "bg-red-500/70"}`} />
      ))}
    </div>
  );
}

export default function ServiceHealth() {
  const { data, loading, error } = useApi(() => network.serviceHealth.list(), [], { pollingInterval: 60000 });
  const [editing, setEditing] = useState(null); // "new" or a service
  const [removing, setRemoving] = useState(null);
  const { run, busy } = useAction();
  const all = data ?? [];
  const count = (...states) => fmtNum(all.filter((s) => states.includes(s.state)).length);

  const metrics = [
    { label: "Services", value: fmtNum(all.length), icon: HeartPulse, color: "emerald" },
    { label: "Up", value: count("up", "below target"), icon: ShieldCheck, color: "emerald" },
    { label: "Below target", value: count("below target"), icon: AlertTriangle, color: "amber" },
    { label: "Down", value: count("down"), icon: Activity, color: "red" },
  ];

  return (
    <SolutionShell solutionId="performance" title="Service Health" subtitle="Websites and online services, checked every five minutes"
      actions={<PrimaryBtn onClick={() => setEditing("new")}><Plus size={14} /> Add service</PrimaryBtn>}>
      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && !data} />

      {loading && !data ? <Loading rows={3} /> : !all.length ? (
        !error && (
          <Section>
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-slate-900 dark:text-white">No services are being watched</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">Add your website, customer portal or any public https:// address. You'll see when it goes down, how fast it answers and when its certificate expires.</p>
            </div>
          </Section>
        )
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {all.map((s) => {
            const [label, variant] = STATE[s.state] ?? [s.state, "neutral"];
            const facts = [
              ["Last 30 days", s.availability == null ? "—" : `${s.availability}%`],
              ["Target", `${s.target}%`],
              ["Average response", s.latencyMs == null ? "—" : `${fmtNum(s.latencyMs)} ms`],
              ["Allowed downtime left", s.budgetLeft == null ? "—" : `${s.budgetLeft}%`],
              ["Certificate expires", fmtDate(s.certExpiresAt)],
              ["Last checked", timeAgo(s.lastCheckedAt)],
            ];
            return (
              <div key={s.id} className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">{s.name}</h3>
                    <a href={s.url} target="_blank" rel="noreferrer" className="block truncate text-xs text-slate-500 hover:underline dark:text-slate-400">{s.url}</a>
                  </div>
                  <StatusBadge label={label} variant={variant} />
                </div>
                <dl className="my-4 grid grid-cols-2 gap-x-4 gap-y-3">
                  {facts.map(([k, v]) => (
                    <div key={k}><dt className="text-[11px] text-slate-500 dark:text-slate-400">{k}</dt><dd className="text-sm font-medium text-slate-900 dark:text-white">{v}</dd></div>
                  ))}
                </dl>
                <Days days={s.days} target={s.target} />
                {s.enabled && s.lastError && <p className="mt-3 text-xs text-red-600 dark:text-red-400">{s.lastError}</p>}
                <div className="mt-auto flex justify-end gap-1 pt-3">
                  <RowBtn icon={s.enabled ? Pause : Play} label={s.enabled ? `Pause ${s.name}` : `Resume ${s.name}`} disabled={busy}
                    onClick={() => run(() => network.serviceHealth.update(s.id, { enabled: !s.enabled }), s.enabled ? "Checks paused" : "Checks resumed")} />
                  <RowBtn icon={Pencil} label={`Edit ${s.name}`} onClick={() => setEditing(s)} />
                  <RowBtn icon={Trash2} label={`Delete ${s.name}`} danger onClick={() => setRemoving(s)} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && <ServiceDialog service={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmDialog title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)}
          onConfirm={async () => { if (await run(() => network.serviceHealth.delete(removing.id), "Service deleted")) setRemoving(null); }}>
          <p>Checks stop and its availability record is deleted.</p>
        </ConfirmDialog>
      )}
    </SolutionShell>
  );
}
