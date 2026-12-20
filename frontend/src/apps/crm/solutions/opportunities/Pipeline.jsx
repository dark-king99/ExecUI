import { useMemo, useState } from "react";
import { Briefcase, DollarSign, Plus, Trophy, Users } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { crm } from "../../../../services/api";
import { SolutionShell, MetricGrid, Loading, ErrorNote, PrimaryBtn, fmtNum, fmtMoney } from "../../components/crm-ui";
import DealDialog, { CloseDealDialog } from "../../components/DealDialog";
import { DEAL_STAGES, isClosed } from "../../components/deals";
import useRecordFocus from "../../../../hooks/useRecordFocus";
import useAction from "../../../../hooks/useAction";

const STAGE_ACCENT = {
  Discovery: "border-t-slate-400", Qualified: "border-t-sky-500", Proposal: "border-t-violet-500",
  Negotiation: "border-t-amber-500", "Closed Won": "border-t-emerald-500", "Closed Lost": "border-t-rose-500",
};

export default function Pipeline() {
  // A deal followed from global search lands on its card.
  const focus = useRecordFocus();
  const { run } = useAction();
  const { data: summary, loading } = useApi(() => crm.pipeline.summary(), [], { pollingInterval: 60000 });
  const { data: deals, loading: dLoading, error, setData } = useApi(() => crm.deals.list(), [], { pollingInterval: 60000 });
  const [dialog, setDialog] = useState(null);   // { deal } to edit, {} for a new one
  const [closing, setClosing] = useState(null); // { deal, stage }
  const [dragging, setDragging] = useState(null);
  const [over, setOver] = useState(null);

  const s = summary ?? {};
  const all = useMemo(() => deals ?? [], [deals]);
  const byStage = useMemo(() => {
    const map = Object.fromEntries(DEAL_STAGES.map((st) => [st, []]));
    all.forEach((d) => { if (map[d.stage]) map[d.stage].push(d); });
    return map;
  }, [all]);

  // The card moves at once, and goes back if the server refuses.
  const save = async (deal, body) => {
    const before = deals;
    setData((rows) => rows.map((d) => (d.id === deal.id ? { ...d, stage: body.stage } : d)));
    const ok = await run(() => crm.deals.update(deal.id, body), `${deal.name} moved to ${body.stage}`);
    if (!ok) setData(before);
    return ok;
  };
  const move = (deal, stage) => {
    if (!deal || deal.stage === stage) return;
    if (isClosed(stage)) setClosing({ deal, stage });
    else save(deal, { stage });
  };

  const metrics = [
    { label: "Open Pipeline", value: s.totalPipelineFmt ?? "—", icon: Briefcase, color: "violet" },
    { label: "Won Revenue", value: s.wonRevenueFmt ?? "—", icon: DollarSign, color: "emerald" },
    { label: "Active Reps", value: fmtNum(s.activeReps ?? 0), icon: Users, color: "sky" },
    { label: "Total Deals", value: fmtNum(all.length), icon: Trophy, color: "amber" },
  ];

  return (
    <SolutionShell solutionId="opportunities" title="Pipeline" subtitle="Drag a deal to its new stage, or choose the stage on its card. Open a deal to edit it."
      actions={<PrimaryBtn color="violet" onClick={() => setDialog({})}><Plus size={15} /> New deal</PrimaryBtn>}>
      {dialog && <DealDialog deal={dialog.deal} onClose={() => setDialog(null)} />}
      {closing && <CloseDealDialog {...closing} onClose={() => setClosing(null)} onSave={async (body) => { if (await save(closing.deal, body)) setClosing(null); }} />}
      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && !summary} />

      {dLoading && all.length === 0 ? <Loading rows={6} /> : (
        <div className="overflow-x-auto pb-2">
          <div className="flex gap-3 min-w-max">
            {DEAL_STAGES.map((stage) => {
              const cards = byStage[stage];
              return (
                <section key={stage} aria-label={stage}
                  onDragOver={(e) => { if (dragging) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(stage); } }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver((o) => (o === stage ? null : o)); }}
                  onDrop={(e) => { e.preventDefault(); move(all.find((d) => d.id === dragging), stage); setDragging(null); setOver(null); }}
                  className={`w-64 shrink-0 rounded-xl border-t-2 ${STAGE_ACCENT[stage]} border transition-colors ${over === stage && dragging ? "border-teal-500 bg-teal-50 dark:bg-teal-500/10" : "border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/50"}`}>
                  <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">{stage}</span>
                      <span className="text-xs text-slate-400">{cards.length}</span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">{fmtMoney(cards.reduce((t, d) => t + (d.rawValue ?? 0), 0))}</div>
                  </div>
                  <div className="p-2 space-y-2 min-h-24 max-h-[30rem] overflow-y-auto">
                    {cards.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">No deals</div>
                    ) : cards.map((d) => (
                      <div key={d.id} data-record-id={d.id} draggable
                        onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", d.name); setDragging(d.id); }}
                        onDragEnd={() => { setDragging(null); setOver(null); }}
                        className={focus.className(d.id, `cursor-grab active:cursor-grabbing bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 p-3 shadow-sm ${dragging === d.id ? "opacity-50" : ""}`)}>
                        <button type="button" onClick={() => setDialog({ deal: d })} className="block w-full text-left text-sm font-medium text-slate-900 hover:underline dark:text-white leading-snug">{d.name}</button>
                        <div className="text-xs text-slate-400 mt-1">{d.account}</div>
                        <div className="flex items-center justify-between mt-2">
                          <span className="text-sm font-semibold text-violet-600 dark:text-violet-400">{d.value}</span>
                          {!isClosed(stage) && <span className="text-[11px] text-slate-400">{d.probability}%</span>}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-1.5 truncate">{[d.owner, d.closeDate && `${isClosed(stage) ? "closed" : "expected"} ${d.closeDate}`].filter(Boolean).join(" · ")}</div>
                        {d.closeReason && stage === "Closed Lost" && <div className="text-[11px] text-slate-500 mt-1">{d.closeReason}</div>}
                        <select value={stage} aria-label={`Stage of ${d.name}`} onChange={(e) => move(d, e.target.value)}
                          className="mt-2 w-full rounded-md border border-slate-200 bg-transparent px-1.5 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                          {DEAL_STAGES.map((x) => <option key={x}>{x}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}
    </SolutionShell>
  );
}
