import { Link } from "react-router-dom";
import { Users, Target, Activity, TrendingUp } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, BarList, Loading, ErrorNote, Empty, fmtNum } from "../../components/mkt-ui";
import { PeopleTable, STAGES } from "./people";

export default function Overview() {
  const { data, loading, error } = useApi(() => marketing.people.list(), [], { pollingInterval: 120000 });
  const { data: journeys } = useApi(() => marketing.journeys.list(), [], { pollingInterval: 120000 });
  const people = data?.people ?? [];
  const open = people.filter((p) => p.stage !== "Customer");
  const running = (journeys ?? []).filter((j) => j.status === "active");
  return (
    <SolutionShell solutionId="account-engagement" title="Account Engagement" subtitle="Who is paying attention, and who to talk to next">
      <ErrorNote error={error} />
      <MetricGrid cols={4} loading={loading && !data} items={[
        { label: "Contacts", value: fmtNum(data?.total), icon: Users },
        { label: "Grade A or B, not yet customers", value: fmtNum(open.filter((p) => ["A", "B"].includes(p.grade)).length), icon: Target },
        { label: "Active in 90 days", value: fmtNum(people.filter((p) => p.lastActivity).length), icon: Activity },
        { label: "Journeys running", value: journeys ? fmtNum(running.length) : "—", icon: TrendingUp },
      ]} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Section title="Where people are">
          {!data ? !error && <Loading rows={3} /> : <BarList items={STAGES.map((s) => ({ label: s, value: people.filter((p) => p.stage === s).length }))} format={fmtNum} />}
        </Section>
        <Section title="Most engaged, not yet customers" className="lg:col-span-2" pad={false} actions={<Link to="/marketing/account-engagement/prospects" className="text-xs font-medium text-indigo-600 dark:text-indigo-400">See everyone</Link>}>
          {!data ? !error && <Loading table rows={4} /> : open.length === 0 ? <Empty>No contacts yet. Add them in the CRM or bring them in through Data Streams.</Empty> : <PeopleTable people={open.slice(0, 6)} />}
        </Section>
      </div>
    </SolutionShell>
  );
}
