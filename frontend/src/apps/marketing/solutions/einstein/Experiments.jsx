import { useState } from "react";
import { FlaskConical, Plus, Play, Trophy, Check, Pencil, Trash2, X } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { marketing } from "../../../../services/api";
import { SolutionShell, MetricGrid, BarList, Loading, ErrorNote, Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn, RowBtn, Empty, fmtNum } from "../../components/mkt-ui";

const STATUS = { running: ["Running", "success"], completed: ["Finished", "info"], paused: ["Paused", "warning"], draft: ["Not started", "neutral"] };
const METRICS = { conversion_rate: "Conversions", click_rate: "Clicks", engagement: "Engagement" };
const blank = () => ({ name: "", metric: "conversion_rate", hypothesis: "", variants: [{ name: "Control", visitors: 0, conversions: 0 }, { name: "Version B", visitors: 0, conversions: 0 }] });

function Editor({ experiment, onClose }) {
  const { run, busy } = useAction();
  const [f, setF] = useState(() => (experiment ? { name: experiment.name, metric: experiment.metric ?? "conversion_rate", hypothesis: experiment.hypothesis ?? "", variants: experiment.variants.map(({ name, visitors, conversions }) => ({ name, visitors, conversions })) } : blank()));
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setV = (i, k, v) => setF((p) => ({ ...p, variants: p.variants.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const save = async () => { if (await run(() => (experiment ? marketing.experiments.update(experiment.id, f) : marketing.experiments.create(f)), experiment ? "Saved" : "Experiment created")) onClose(); };
  return (
    <Modal title={experiment ? `Update ${experiment.name}` : "New experiment"} description="Run the versions wherever they live, then enter how many people saw each and how many acted." onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !f.name.trim()} onClick={save}>{busy ? "Saving…" : "Save"}</PrimaryBtn></>}>
      <Field label="Name"><TextInput value={f.name} onChange={set("name")} placeholder="Shorter signup form" /></Field>
      <Field label="What do you expect?"><TextInput value={f.hypothesis} onChange={set("hypothesis")} placeholder="Fewer fields will bring more signups" /></Field>
      <Field label="What counts as success"><SelectInput value={f.metric} onChange={set("metric")}>{Object.entries(METRICS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectInput></Field>
      <div className="space-y-2">
        <div className="grid grid-cols-[1fr_6rem_6rem_2rem] gap-2 text-xs font-medium text-slate-500"><span>Version</span><span>Saw it</span><span>{METRICS[f.metric]}</span></div>
        {f.variants.map((v, i) => (
          <div key={i} className="grid grid-cols-[1fr_6rem_6rem_2rem] items-center gap-2">
            <TextInput aria-label={`Name of version ${i + 1}`} value={v.name} onChange={(e) => setV(i, "name", e.target.value)} />
            <TextInput aria-label={`People who saw ${v.name}`} type="number" min={0} value={v.visitors} onChange={(e) => setV(i, "visitors", e.target.value)} />
            <TextInput aria-label={`${METRICS[f.metric]} for ${v.name}`} type="number" min={0} value={v.conversions} onChange={(e) => setV(i, "conversions", e.target.value)} />
            {f.variants.length > 2 && i > 0 && <RowBtn icon={X} danger label={`Remove ${v.name}`} onClick={() => setF((p) => ({ ...p, variants: p.variants.filter((_, j) => j !== i) }))} />}
          </div>
        ))}
        {f.variants.length < 6 && <GhostBtn type="button" onClick={() => setF((p) => ({ ...p, variants: [...p.variants, { name: `Version ${String.fromCharCode(65 + p.variants.length)}`, visitors: 0, conversions: 0 }] }))}><Plus size={13} /> Version</GhostBtn>}
        <p className="text-xs text-slate-500">The first version is what you use today. The others are compared with it.</p>
      </div>
    </Modal>
  );
}

export default function Experiments() {
  const { run, busy } = useAction();
  const { data, loading, error } = useApi(() => marketing.experiments.list(), [], { pollingInterval: 60000 });
  const [editing, setEditing] = useState(null);
  const [asking, setAsking] = useState(null); // { what: "finish" | "delete", e }
  const all = data ?? [];
  const count = (s) => fmtNum(all.filter((e) => e.status === s).length);
  const api = marketing.experiments;
  return (
    <SolutionShell solutionId="einstein" title="Experiments" subtitle="Find out which version works better, and when the difference is real"
      actions={<PrimaryBtn onClick={() => setEditing({})}><Plus size={15} /> New experiment</PrimaryBtn>}>
      {editing && <Editor experiment={editing.id ? editing : null} onClose={() => setEditing(null)} />}
      {asking && (
        <ConfirmDialog title={asking.what === "finish" ? `Finish ${asking.e.name}?` : `Delete ${asking.e.name}?`} confirmLabel={asking.what === "finish" ? "Finish" : "Delete"} onClose={() => setAsking(null)}
          onConfirm={async () => { await run(() => (asking.what === "finish" ? api.finish(asking.e.id) : api.delete(asking.e.id)), asking.what === "finish" ? "Experiment finished" : "Experiment deleted"); setAsking(null); }}>
          <p>{asking.what === "finish" ? `The result is kept as it stands and can't be changed: ${asking.e.verdict}` : "Its versions and results are deleted."}</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      <MetricGrid cols={4} loading={loading && !data} items={[
        { label: "Experiments", value: fmtNum(all.length), icon: FlaskConical }, { label: "Running", value: count("running"), icon: Play },
        { label: "Finished", value: count("completed"), icon: Check }, { label: "With a winner", value: fmtNum(all.filter((e) => e.winner).length), icon: Trophy },
      ]} />
      {loading && !data ? <Loading rows={4} /> : all.length === 0 ? <Empty>No experiments yet.</Empty> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {all.map((e) => {
            const [label, variant] = STATUS[e.status] ?? STATUS.draft;
            return (
              <div key={e.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><h3 className="text-sm font-semibold text-slate-900 dark:text-white">{e.name}</h3>{e.hypothesis && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{e.hypothesis}</p>}</div>
                  <StatusBadge label={label} variant={variant} />
                </div>
                <BarList items={e.variants.map((v) => ({ label: v.name === e.winner ? `${v.name} (winner)` : v.name, value: v.rate ?? 0, sub: `${fmtNum(v.conversions)} of ${fmtNum(v.visitors)}` }))} format={(v) => `${v}%`} />
                <p className="flex-1 text-sm text-slate-700 dark:text-slate-200">{e.verdict}{e.confidence != null && <span className="block text-xs text-slate-500">{e.confidence}% confidence{e.lift != null && `, ${e.lift > 0 ? "+" : ""}${e.lift}% against ${e.variants[0].name}`}</span>}</p>
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                  {["draft", "paused"].includes(e.status) && <GhostBtn disabled={busy} onClick={() => run(() => api.start(e.id), "Started")}>Start</GhostBtn>}
                  {e.status === "running" && <GhostBtn disabled={busy} onClick={() => run(() => api.pause(e.id), "Paused")}>Pause</GhostBtn>}
                  {["running", "paused"].includes(e.status) && <GhostBtn onClick={() => setAsking({ what: "finish", e })}>Finish</GhostBtn>}
                  <span className="ml-auto flex gap-1">
                    {e.status !== "completed" && <RowBtn icon={Pencil} label={`Enter results for ${e.name}`} onClick={() => setEditing(e)} />}
                    <RowBtn icon={Trash2} danger label={`Delete ${e.name}`} onClick={() => setAsking({ what: "delete", e })} />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </SolutionShell>
  );
}
