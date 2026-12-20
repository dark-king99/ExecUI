import { Award, Filter } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { SolutionShell, Section, BarList, Loading, ErrorNote, fmtNum } from "../../components/mkt-ui";
import { GRADES } from "./people";

export default function Scoring() {
  const { data, error } = useApi(() => marketing.people.list(), [], { pollingInterval: 120000 });
  return (
    <SolutionShell solutionId="account-engagement" title="Scoring & Grading" subtitle="How a score from 0 to 100 is worked out">
      <ErrorNote error={error} />
      {!data ? !error && <Loading rows={3} /> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Section title="Points" subtitle="Each rule counts once" icon={Filter}>
            <ul>
              {data.rules.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 text-sm last:border-0 dark:border-slate-800">
                  <span className="text-slate-700 dark:text-slate-200">{r.label}<span className="block text-xs text-slate-500">{fmtNum(data.people.filter((p) => p.reasons.some((x) => x.label === r.label)).length)} people</span></span>
                  <span className={`font-semibold tabular-nums ${r.points < 0 ? "text-rose-700 dark:text-rose-400" : "text-slate-900 dark:text-white"}`}>{r.points > 0 ? `+${r.points}` : r.points}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Grades" subtitle="How many people have each" icon={Award}>
            <BarList items={Object.entries(GRADES).map(([g, [range]]) => ({ label: `${g}: ${range}`, value: data.people.filter((p) => p.grade === g).length }))} format={fmtNum} />
          </Section>
        </div>
      )}
    </SolutionShell>
  );
}
