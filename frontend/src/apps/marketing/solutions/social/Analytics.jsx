import { Link } from "react-router-dom";
import { Users, Send, Heart, Eye, TrendingUp } from "lucide-react";
import { marketing } from "../../../../services/api";
import { useApi } from "../../../../hooks/useApi";
import { SolutionShell, MetricGrid, Section, BarList, Loading, ErrorNote, Empty, fmtNum } from "../../components/mkt-ui";
import { platformMeta } from "./platformMeta";

export default function Analytics() {
  const { data, loading, error } = useApi(() => marketing.social.analytics(), []);
  if (loading && !data) return <SolutionShell solutionId="social"><Loading rows={3} /></SolutionShell>;
  const a = data ?? { byPlatform: [] };
  return (
    <SolutionShell solutionId="social" title="Analytics" subtitle="From the numbers you recorded on each post">
      <ErrorNote error={error} />
      <MetricGrid cols={4} items={[
        { label: "Followers", value: fmtNum(a.totalFollowers), icon: Users },
        { label: "Posts out", value: fmtNum(a.publishedCount), icon: Send },
        { label: "Reach", value: a.measured ? fmtNum(a.reach) : "—", icon: Eye },
        { label: "Engagement rate", value: a.engagementRate != null ? `${a.engagementRate}%` : "—", icon: TrendingUp },
      ]} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Section title="Followers by account" icon={Users}>
          {a.byPlatform.length ? <BarList items={a.byPlatform.map((p) => ({ label: `${platformMeta(p.platform).name} @${p.handle}`, value: p.followers }))} format={fmtNum} /> : <Empty>Add your <Link className="text-indigo-600 dark:text-indigo-400" to="/marketing/social/accounts">accounts</Link> to see followers.</Empty>}
        </Section>
        <Section title="Engagement" subtitle={a.measured ? `From ${a.measured} of ${a.publishedCount} posts` : undefined} icon={Heart}>
          {a.measured ? <BarList items={[{ label: "Likes", value: a.likes }, { label: "Comments", value: a.comments }, { label: "Shares", value: a.shares }]} format={fmtNum} />
            : <Empty>Record a post&apos;s numbers in the <Link className="text-indigo-600 dark:text-indigo-400" to="/marketing/social/calendar">calendar</Link> to see them here.</Empty>}
        </Section>
      </div>
    </SolutionShell>
  );
}
