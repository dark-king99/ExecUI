import { useState, useMemo } from "react";
import { UserPlus, Plus, Search, Target, Flame, CheckCircle2, ArrowRightCircle, Pencil } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { crm } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, PrimaryBtn, RowBtn, Pill, fmtNum } from "../../components/crm-ui";
import DealDialog from "../../components/DealDialog";
import { LEAD_STAGES } from "../../components/deals";

const STAGES = ["all", ...LEAD_STAGES];

export default function Inbox() {
  const { run, busy } = useAction();
  const [dialog, setDialog] = useState(null); // { deal } to edit, {} for a new one
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("all");
  const { data: leads, loading, error } = useApi(() => crm.leads.list(), [], { pollingInterval: 60000 });

  const convert = (l) => run(() => crm.leads.convert(l.id), `${l.name} moved to the pipeline`);
  const setLeadStage = (l, next) => run(() => crm.leads.update(l.id, { stage: next }), `${l.name}: ${next}`);

  const all = useMemo(() => leads ?? [], [leads]);
  const filtered = useMemo(() => all.filter((l) => {
    const ms = stage === "all" || l.stage === stage;
    const mq = !search || `${l.name} ${l.company ?? ""} ${l.email ?? ""} ${l.owner ?? ""}`.toLowerCase().includes(search.toLowerCase());
    return ms && mq;
  }), [all, search, stage]);

  const metrics = [
    { label: "Total Leads", value: fmtNum(all.length), icon: UserPlus, color: "amber" },
    { label: "New", value: fmtNum(all.filter((l) => l.stage === "New").length), icon: Flame, color: "orange" },
    { label: "Qualified", value: fmtNum(all.filter((l) => l.stage === "Qualified").length), icon: CheckCircle2, color: "emerald" },
    { label: "Avg Score", value: all.length ? Math.round(all.reduce((s, l) => s + (l.score ?? 0), 0) / all.length) : "—", icon: Target, color: "sky" },
  ];

  return (
    <SolutionShell solutionId="leads" title="Lead Inbox" subtitle="Every inbound and outbound lead in one queue"
      actions={<PrimaryBtn color="amber" onClick={() => setDialog({})}><Plus size={15} /> New lead</PrimaryBtn>}>
      {dialog && <DealDialog lead deal={dialog.deal} onClose={() => setDialog(null)} />}
      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && all.length === 0} />

      <Section title={`${fmtNum(filtered.length)} Leads`} pad={false}
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1 bg-white dark:bg-slate-900">
              <Search size={13} className="text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className="text-sm bg-transparent outline-none text-slate-900 dark:text-white w-28" />
            </div>
          </div>
        }>
        <div className="px-5 pt-3 flex gap-1.5 flex-wrap">
          {STAGES.map((s) => (
            <button key={s} onClick={() => setStage(s)} className={`text-xs px-2.5 py-1 rounded-full border transition ${stage === s ? "bg-amber-500 text-white border-amber-500" : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-400"}`}>{s === "all" ? "All" : s}</button>
          ))}
        </div>
        {loading && all.length === 0 ? <div className="p-3"><Loading table /></div> : (
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  {["Lead", "Source", "Score", "Value", "Owner", "Stage", ""].map((h, i) => (
                    <th key={i} className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-500">No leads found.</td></tr>
                ) : filtered.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="px-5 py-3">
                      <button type="button" onClick={() => setDialog({ deal: l })} className="font-medium text-left text-slate-900 hover:underline dark:text-white">{l.name}</button>
                      <div className="text-xs text-slate-400">{[l.company !== l.name && l.company, l.email].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="px-5 py-3"><Pill color="amber">{l.source}</Pill></td>
                    <td className="px-5 py-3">
                      <span title={l.scoreReasons?.join(", ") || "No signals yet"} className={`text-xs font-semibold ${l.score >= 80 ? "text-emerald-600" : l.score >= 60 ? "text-amber-600" : "text-slate-500"}`}>{l.score}</span>
                    </td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{l.value}</td>
                    <td className="px-5 py-3 text-slate-500">{l.owner ?? "—"}</td>
                    <td className="px-5 py-3">
                      <select value={l.stage} disabled={busy} aria-label={`Stage of ${l.name}`} onChange={(e) => setLeadStage(l, e.target.value)}
                        className="rounded-md border border-slate-200 bg-transparent px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                        {LEAD_STAGES.map((x) => <option key={x}>{x}</option>)}
                      </select>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {["New", "Contacted"].includes(l.stage) && (
                          <button type="button" onClick={() => convert(l)} disabled={busy} title="Qualify this lead and move it into the pipeline"
                            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline disabled:opacity-50 dark:text-teal-300">
                            <ArrowRightCircle size={13} /> Convert
                          </button>
                        )}
                        <RowBtn icon={Pencil} label={`Edit ${l.name}`} onClick={() => setDialog({ deal: l })} />
                      </div>
                    </td>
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
