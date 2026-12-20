import { Link } from "react-router-dom";
import { Eye, MousePointerClick, Globe, TrendingUp, Layers } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, BarList, Loading, ErrorNote, Empty, fmtNum } from "../../components/mkt-ui";

export default function Overview() {
  const { data: m, loading, error } = useApi(() => marketing.web.metrics(), [], { pollingInterval: 120000 });
  const { data: campaigns } = useApi(() => marketing.web.list(), [], { pollingInterval: 120000 });
  const seen = (campaigns ?? []).filter((c) => c.views > 0).sort((a, b) => b.rate - a.rate);
  const link = <Link to="/marketing/personalization/campaigns" className="font-medium text-indigo-600 dark:text-indigo-400">Web Campaigns</Link>;

  return (
    <SolutionShell solutionId="personalization" title="Personalization" subtitle="Banners and popups on your own website">
      <ErrorNote error={error} />
      <MetricGrid cols={4} loading={loading && !m} items={[
        { label: "Showing now", value: fmtNum(m?.active), icon: Layers },
        { label: "Seen", value: fmtNum(m?.impressions), icon: Eye },
        { label: "Clicked", value: m?.clickRate != null ? `${m.clickRate}%` : "—", icon: MousePointerClick },
        { label: "Average gain from tests", value: m?.lift != null ? `${m.lift > 0 ? "+" : ""}${m.lift}%` : "—", icon: TrendingUp },
      ]} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Section title="Click rate by campaign" icon={MousePointerClick} className="lg:col-span-2">
          {!campaigns ? <Loading rows={3} /> : seen.length
            ? <BarList items={seen.slice(0, 8).map((c) => ({ label: c.name, value: c.rate, sub: `${fmtNum(c.views)} seen` }))} format={(v) => `${v}%`} />
            : <Empty>Nothing has been seen yet. Create a campaign in {link}.</Empty>}
        </Section>
        <Section title="Your website" icon={Globe}>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {!m ? "…" : m.installed
              ? <>The script is on <strong className="font-medium text-slate-900 dark:text-white">{m.lastHost ?? "your site"}</strong>, last loaded {new Date(m.lastSeenAt).toLocaleString()}.</>
              : <>The script isn&apos;t on your site yet. Copy it from {link} and add it to your pages.</>}
          </p>
        </Section>
      </div>
    </SolutionShell>
  );
}
