import { Link } from "react-router-dom";
import { CheckCircle2, MinusCircle, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { network } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, GhostBtn, fmtNum } from "../../components/net-ui";

const STATUS = {
  fail: { icon: XCircle, tone: "text-red-600 dark:text-red-400", label: "Not met" },
  pass: { icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400", label: "Met" },
  none: { icon: MinusCircle, tone: "text-slate-400", label: "Nothing to check yet" },
};
const ORDER = ["fail", "pass", "none"];

export default function Policies() {
  const { data, loading, error, refetch } = useApi(() => network.policies.list(), [], { pollingInterval: 120000 });
  const all = [...(data ?? [])].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const count = (s) => fmtNum(all.filter((p) => p.status === s).length);

  const metrics = [
    { label: "Checks", value: fmtNum(all.length), icon: ShieldCheck, color: "sky" },
    { label: "Met", value: count("pass"), icon: CheckCircle2, color: "emerald" },
    { label: "Not met", value: count("fail"), icon: XCircle, color: "red" },
    { label: "Nothing to check yet", value: count("none"), icon: MinusCircle, color: "amber" },
  ];

  return (
    <SolutionShell solutionId="security" title="Policies" subtitle="Good practice for running a network, checked against your own data"
      actions={<GhostBtn onClick={refetch} disabled={loading}><RefreshCw size={14} /> Check again</GhostBtn>}>
      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && !data} />
      {loading && !data ? <Loading rows={3} /> : all.length > 0 && (
        <Section pad={false}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {all.map((p) => {
              const s = STATUS[p.status];
              return (
                <li key={p.id} className="flex gap-3 px-5 py-4">
                  <s.icon size={18} className={`mt-0.5 shrink-0 ${s.tone}`} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{p.name}</h3>
                      <span className={`text-xs font-medium ${s.tone}`}>{s.label}</span>
                    </div>
                    <p className="text-sm text-slate-500 dark:text-slate-400">{p.description}</p>
                    {p.status === "fail" && (
                      <>
                        <ul className="mt-2 max-h-40 list-disc overflow-y-auto pl-4 text-sm text-slate-700 dark:text-slate-300">
                          {p.items.map((x, i) => <li key={i}>{x}</li>)}
                          {p.failing > p.items.length && <li>and {p.failing - p.items.length} more</li>}
                        </ul>
                        <Link to={p.path} className="mt-2 inline-block text-sm font-medium text-teal-700 hover:underline dark:text-teal-400">Open where this is fixed</Link>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </SolutionShell>
  );
}
