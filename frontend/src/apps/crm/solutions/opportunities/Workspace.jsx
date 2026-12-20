import { useState, useMemo } from "react";
import { Target, Plus, Search, DollarSign, Trophy, Pencil } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { crm } from "../../../../services/api";
import StatusBadge from "../../../../components/ui/StatusBadge";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, PrimaryBtn, RowBtn, fmtNum } from "../../components/crm-ui";
import DealDialog from "../../components/DealDialog";
import { DEAL_STAGES, STAGE_VARIANT } from "../../components/deals";

const STAGES = ["all", ...DEAL_STAGES];

export default function Workspace() {
  const [dialog, setDialog] = useState(null); // { deal } to edit, {} for a new one
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("all");
  const { data: opps, loading, error } = useApi(() => crm.deals.list(), [], { pollingInterval: 60000 });
  const { data: summary } = useApi(() => crm.opportunities.summary(), [], { pollingInterval: 120000 });

  const all = useMemo(() => opps ?? [], [opps]);
  const open = all.filter((o) => o.status === "active");
  const filtered = useMemo(() => all.filter((o) => {
    const ms = stage === "all" || o.stage === stage;
    const mq = !search || `${o.name} ${o.account} ${o.owner ?? ""}`.toLowerCase().includes(search.toLowerCase());
    return ms && mq;
  }), [all, search, stage]);

  const s = summary ?? {};
  const metrics = [
    { label: "Open Opportunities", value: fmtNum(s.total ?? open.length), icon: Target, color: "violet" },
    { label: "Open Value", value: s.valueFmt ?? "—", icon: DollarSign, color: "emerald" },
    { label: "Won", value: fmtNum(s.won ?? all.filter((o) => o.stage === "Closed Won").length), icon: Trophy, color: "amber" },
    { label: "Avg Probability", value: open.length ? `${Math.round(open.reduce((a, o) => a + (o.probability ?? 0), 0) / open.length)}%` : "—", icon: Target, color: "sky" },
  ];

  return (
    <SolutionShell solutionId="opportunities" title="Opportunity Workspace" subtitle="Manage and update every opportunity in your book"
      actions={<PrimaryBtn color="violet" onClick={() => setDialog({})}><Plus size={15} /> New opportunity</PrimaryBtn>}>
      {dialog && <DealDialog deal={dialog.deal} onClose={() => setDialog(null)} />}
      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && all.length === 0} />

      <Section title="Opportunities" pad={false}
        actions={
          <div className="flex items-center gap-1.5 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1 bg-white dark:bg-slate-900">
            <Search size={13} className="text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className="text-sm bg-transparent outline-none text-slate-900 dark:text-white w-28" />
          </div>
        }>
        <div className="px-5 pt-3 flex gap-1.5 flex-wrap">
          {STAGES.map((st) => (
            <button key={st} onClick={() => setStage(st)} className={`text-xs px-2.5 py-1 rounded-full border transition ${stage === st ? "bg-violet-600 text-white border-violet-600" : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-violet-400"}`}>{st === "all" ? "All" : st}</button>
          ))}
        </div>
        {loading && all.length === 0 ? <div className="p-3"><Loading table /></div> : (
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  {["Opportunity", "Owner", "Value", "Probability", "Close Date", "Stage", ""].map((h) => (
                    <th key={h} className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-500">No opportunities found.</td></tr>
                ) : filtered.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="px-5 py-3">
                      <button type="button" onClick={() => setDialog({ deal: o })} className="font-medium text-left text-slate-900 hover:underline dark:text-white">{o.name}</button>
                      <div className="text-xs text-slate-400">{o.account}</div>
                    </td>
                    <td className="px-5 py-3 text-slate-500">{o.owner ?? "—"}</td>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-white">{o.value}</td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{o.probability}%</td>
                    <td className="px-5 py-3 text-slate-400 text-xs">{o.closeDate ?? "—"}</td>
                    <td className="px-5 py-3"><StatusBadge label={o.stage} variant={STAGE_VARIANT[o.stage] ?? "neutral"} /></td>
                    <td className="px-5 py-3 text-right"><RowBtn icon={Pencil} label={`Edit ${o.name}`} onClick={() => setDialog({ deal: o })} /></td>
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
