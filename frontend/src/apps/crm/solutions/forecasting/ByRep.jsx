import { BarChart3, Users, ShieldCheck, Briefcase } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { crm } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, Loading, Attainment, fmtMoney, fmtNum } from "../../components/crm-ui";

export default function ByRep() {
  const { data: reps, loading } = useApi(() => crm.forecast.byRep(), [], { pollingInterval: 60000 });
  const all = reps ?? [];

  const total = (k) => all.reduce((t, r) => t + (r[k] ?? 0), 0);

  const metrics = [
    { label: "Reps with deals", value: fmtNum(all.length), icon: Users, color: "emerald" },
    { label: "Won this quarter", value: fmtMoney(total("won")), icon: BarChart3, color: "amber" },
    { label: "Commit", value: fmtMoney(total("commit")), icon: ShieldCheck, color: "sky" },
    { label: "Open pipeline", value: fmtMoney(total("pipeline")), icon: Briefcase, color: "violet" },
  ];

  return (
    <SolutionShell solutionId="forecasting" title="Forecast by Rep" subtitle="Won, commit and pipeline this quarter, against each rep's target">
      <MetricGrid items={metrics} cols={4} loading={loading && all.length === 0} />

      <Section title="Rep Roll-up" icon={Users} pad={false}>
        {loading && all.length === 0 ? <Loading table /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  {["Rep", "Target", "Won", "Commit", "Pipeline", "Deals", "Attainment"].map((h) => (
                    <th key={h} className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {all.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-500">No deals are due to close this quarter.</td></tr>
                ) : all.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-white">{r.name}</td>
                    <td className="px-5 py-3 text-slate-500">{r.quotaFmt ?? "—"}</td>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-white">{r.wonFmt}</td>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-white">{r.commitFmt}</td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{r.pipelineFmt}</td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{fmtNum(r.deals)}</td>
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
