import { Link } from "react-router-dom";
import { FlaskConical, AlertTriangle, TrendingUp, Phone } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, Empty, Pill, fmtNum } from "../../components/mkt-ui";

const more = (to, label) => <Link to={to} className="text-xs font-medium text-indigo-600 dark:text-indigo-400">{label}</Link>;

export default function Overview() {
  const { data: s, loading, error } = useApi(() => marketing.people.signals(), [], { pollingInterval: 120000 });
  const { data: experiments } = useApi(() => marketing.experiments.list(), [], { pollingInterval: 120000 });
  const open = (experiments ?? []).filter((e) => e.status === "running");
  const first = s ? [...s.atRisk.slice(0, 3).map((x) => [x, "At risk", "rose"]), ...s.ready.slice(0, 3).map((x) => [x, "Ready for a call", "emerald"]), ...s.upsell.slice(0, 2).map((x) => [x, "May buy more", "sky"])] : [];

  return (
    <SolutionShell solutionId="einstein" title="ExecAI for Marketing" subtitle="Who needs attention today, and how your tests are going">
      <ErrorNote error={error} />
      <MetricGrid cols={4} loading={loading && !s} items={[
        { label: "Customers at risk", value: fmtNum(s?.counts.atRisk), icon: AlertTriangle },
        { label: "May buy more", value: fmtNum(s?.counts.upsell), icon: TrendingUp },
        { label: "Ready for a call", value: fmtNum(s?.counts.ready), icon: Phone },
        { label: "Experiments running", value: experiments ? fmtNum(open.length) : "—", icon: FlaskConical },
      ]} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Start with these people" actions={more("/marketing/einstein/predictive", "See everyone")}>
          {!s ? !error && <Loading rows={2} /> : first.length === 0 ? <Empty>No one needs attention right now.</Empty> : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {first.map(([p, label, color]) => (
                <li key={p.id} className="flex items-start gap-3 py-2.5">
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-900 dark:text-white">{p.name}</p><p className="text-xs text-slate-500 dark:text-slate-400">{p.reasons.join(". ")}</p></div>
                  <Pill color={color}>{label}</Pill>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Running experiments" actions={more("/marketing/einstein/experiments", "All experiments")}>
          {!experiments ? <Loading rows={2} /> : open.length === 0 ? <Empty>No experiment is running.</Empty> : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {open.slice(0, 6).map((e) => <li key={e.id} className="py-2.5"><p className="text-sm font-medium text-slate-900 dark:text-white">{e.name}</p><p className="text-xs text-slate-500 dark:text-slate-400">{e.verdict}</p></li>)}
            </ul>
          )}
        </Section>
      </div>
    </SolutionShell>
  );
}
