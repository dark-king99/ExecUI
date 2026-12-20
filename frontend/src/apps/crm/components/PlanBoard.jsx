/** The list screen shared by Cadences and Playbooks: cards with start, edit and delete. */
import { useState } from "react";
import { Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useApi } from "../../../hooks/useApi";
import useAction from "../../../hooks/useAction";
import StatusBadge from "../../../components/ui/StatusBadge";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import { SolutionShell, MetricGrid, Loading, ErrorNote, Pill, PrimaryBtn, RowBtn } from "./crm-ui";
import { PlanDialog, StartDialog } from "./StepPlan";

export default function PlanBoard({ solutionId, title, subtitle, noun, api, withCategory, optional, startLabel, onStart, metrics, usage, deleteNote }) {
  const { run } = useAction();
  const { data, loading, error } = useApi(() => api.list(), [], { pollingInterval: 120000 });
  const [editing, setEditing] = useState(null);   // { item } to edit, {} for a new one
  const [starting, setStarting] = useState(null);
  const [removing, setRemoving] = useState(null);
  const all = data ?? [];
  return (
    <SolutionShell solutionId={solutionId} title={title} subtitle={subtitle}
      actions={<PrimaryBtn onClick={() => setEditing({})}><Plus size={15} /> New {noun.toLowerCase()}</PrimaryBtn>}>
      {editing && <PlanDialog noun={noun} item={editing.item} api={api} withCategory={withCategory} onClose={() => setEditing(null)} />}
      {starting && <StartDialog title={startLabel} item={starting} optional={optional} exclude={starting.dealIds} onStart={(dealId) => onStart(starting.id, dealId)} onClose={() => setStarting(null)} />}
      {removing && (
        <ConfirmDialog title={`Delete this ${noun.toLowerCase()}?`} onClose={() => setRemoving(null)}
          onConfirm={async () => { await run(() => api.delete(removing.id), `${noun} deleted`); setRemoving(null); }}>
          <p><strong>{removing.name}</strong> will be deleted. {deleteNote}</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      <MetricGrid items={metrics(all)} cols={4} loading={loading && all.length === 0} />

      {loading && all.length === 0 ? <Loading rows={3} /> : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {all.map((c) => (
            <div key={c.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{c.name}</h3>
                <StatusBadge label={c.active ? "active" : "paused"} variant={c.active ? "success" : "neutral"} />
              </div>
              {c.description && <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">{c.description}</p>}
              {c.stepList?.length ? (
                <ol className="mt-3 flex-1 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  {c.stepList.slice(0, 5).map((s, i) => <li key={i} className="flex justify-between gap-2"><span className="truncate">{i + 1}. {s.title}</span><span className="shrink-0 text-slate-400">day {s.day}</span></li>)}
                  {c.stepList.length > 5 && <li className="text-slate-400">and {c.stepList.length - 5} more</li>}
                </ol>
              ) : <p className="mt-3 flex-1 text-xs text-amber-700 dark:text-amber-400">No steps written yet. Edit it to add them.</p>}
              <div className="flex items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2 text-xs text-slate-400">{withCategory && <Pill>{c.category}</Pill>}{usage(c)}</div>
                <div className="flex items-center">
                  <RowBtn icon={Pencil} label={`Edit ${c.name}`} onClick={() => setEditing({ item: c })} />
                  <RowBtn icon={Trash2} danger label={`Delete ${c.name}`} onClick={() => setRemoving(c)} />
                  <button type="button" disabled={!c.active || !c.stepList?.length} onClick={() => setStarting(c)}
                    className="ml-1 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-slate-700 dark:text-teal-300 dark:hover:bg-teal-500/10"><Play size={12} /> {withCategory ? "Run" : "Add a deal"}</button>
                </div>
              </div>
            </div>
          ))}
          {all.length === 0 && <div className="col-span-full py-10 text-center text-sm text-slate-400">None yet. Create one to turn a routine into a list of tasks.</div>}
        </div>
      )}
    </SolutionShell>
  );
}
