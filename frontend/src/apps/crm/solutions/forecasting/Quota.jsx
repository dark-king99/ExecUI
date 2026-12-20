import { useState } from "react";
import { Gauge, Users, Target, Trophy, Pencil } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { crm } from "../../../../services/api";
import useAction from "../../../../hooks/useAction";
import { useUser } from "../../../../context/UserContext";
import { SolutionShell, MetricGrid, Section, Loading, Modal, Field, TextInput, PrimaryBtn, GhostBtn, Attainment, fmtNum } from "../../components/crm-ui";

function TargetsDialog({ reps, targets, period, onClose }) {
  const { run, busy } = useAction();
  const [team, setTeam] = useState(targets.teamSet ? String(targets.team) : "");
  const [byRep, setByRep] = useState(() => Object.fromEntries(reps.map((r) => [r.id, targets.byUser[r.id] ?? ""])));
  const sum = Object.values(byRep).reduce((t, v) => t + (Number(v) || 0), 0);
  const save = async () => {
    const reps = Object.fromEntries(Object.entries(byRep).map(([id, v]) => [id, Number(v) || null]));
    if (await run(() => crm.forecast.setTargets({ team: Number(team) || null, reps }), "Targets saved")) onClose();
  };
  return (
    <Modal title="Sales targets" description={`The amount to win each quarter${period ? `, starting with ${period}` : ""}. Leave a box empty for no target.`} onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy} onClick={save}>{busy ? "Saving…" : "Save targets"}</PrimaryBtn></>}>
      <Field label="Team target ($)"><TextInput type="number" min="0" value={team} onChange={(e) => setTeam(e.target.value)} placeholder={sum ? `${sum.toLocaleString()} (the reps added up)` : "No target"} /></Field>
      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {reps.map((r) => (
          <label key={r.id} className="grid grid-cols-[1fr_9rem] items-center gap-3 text-sm text-slate-700 dark:text-slate-200">
            <span className="truncate">{r.name}</span>
            <TextInput type="number" min="0" value={byRep[r.id]} onChange={(e) => setByRep((p) => ({ ...p, [r.id]: e.target.value }))} placeholder="No target" />
          </label>
        ))}
      </div>
    </Modal>
  );
}

export default function Quota() {
  const { isAdmin } = useUser();
  const [editing, setEditing] = useState(false);
  const { data: targets } = useApi(() => crm.forecast.targets(), []);
  const { data: summary, loading } = useApi(() => crm.reps.summary(), [], { pollingInterval: 60000 });
  const { data: reps } = useApi(() => crm.reps.list(), [], { pollingInterval: 60000 });

  const s = summary ?? {};
  const all = reps ?? [];

  const metrics = [
    { label: "Team target", value: s.quotaFmt ?? "Not set", icon: Target, color: "emerald" },
    { label: "Won this quarter", value: s.wonFmt ?? "—", icon: Trophy, color: "sky" },
    { label: "Attainment", value: s.attainment != null ? `${s.attainment}%` : "—", icon: Gauge, color: "amber" },
    { label: "Reps", value: fmtNum(s.total ?? all.length), icon: Users, color: "violet" },
  ];

  return (
    <SolutionShell solutionId="forecasting" title="Quota Attainment" subtitle={`Won deals against target${s.period ? `, ${s.period}` : ""}`}
      actions={isAdmin && targets && reps && <PrimaryBtn onClick={() => setEditing(true)}><Pencil size={14} /> Set targets</PrimaryBtn>}>
      {editing && <TargetsDialog reps={all} targets={targets} period={s.period} onClose={() => setEditing(false)} />}
      {summary && s.quota == null && <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">No targets have been set yet, so there is no attainment to show. {isAdmin ? "Choose “Set targets” to add them." : "An administrator can add them here."}</p>}
      <MetricGrid items={metrics} cols={4} loading={loading && !summary} />

      <Section title="Rep Attainment" icon={Gauge} pad={false}>
        {!reps ? <Loading table /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  {["Rep", "Department", "Open pipeline", "Target", "Won", "Win Rate", "Attainment"].map((h) => (
                    <th key={h} className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {all.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-500">No reps found.</td></tr>
                ) : all.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="px-5 py-3">
                      <div className="font-medium text-slate-900 dark:text-white">{r.name}</div>
                      <div className="text-xs text-slate-400">{r.email}</div>
                    </td>
                    <td className="px-5 py-3 text-slate-500">{r.department}</td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{r.pipelineFmt}</td>
                    <td className="px-5 py-3 text-slate-500">{r.quotaFmt ?? "—"}</td>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-white">{r.wonFmt}</td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{r.winRate == null ? "—" : `${r.winRate}%`}</td>
                    <td className="px-5 py-3"><Attainment pct={r.attainment} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </SolutionShell>
  );
}
