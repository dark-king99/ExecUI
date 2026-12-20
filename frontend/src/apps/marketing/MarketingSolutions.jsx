import { useNavigate } from "react-router-dom";
import { ArrowRight, Megaphone, DollarSign, Users, TrendingUp } from "lucide-react";
import Greeting from "../../components/Greeting";
import { useApi } from "../../hooks/useApi";
import { marketing } from "../../services/api";
import { colorOf } from "./solutions.config";
import { MetricGrid, fmtMoney, fmtNum } from "./components/mkt-ui";
import { canAccessSolution } from "../../lib/access";
import { useUser } from "../../context/UserContext";
import { useMarketingSolutions } from "../../context/IndustryContext";

function SolutionCard({ solution }) {
  const navigate = useNavigate();
  const c = colorOf(solution.color);
  const Icon = solution.icon;
  return (
    <button
      onClick={() => navigate(solution.pages[0].path)}
      className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm hover:shadow-md transition"
    >
      <div className="flex items-start justify-between mb-4">
        <div className="h-11 w-11 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 flex items-center justify-center">
          <Icon size={20} />
        </div>
        <ArrowRight size={16} className="text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 group-hover:text-slate-400 transition" />
      </div>
      <h3 className="font-semibold text-slate-900 dark:text-white">{solution.name}</h3>
      <p className={`text-xs font-medium mt-0.5 ${c.text}`}>{solution.tagline}</p>
      <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 leading-relaxed line-clamp-3">{solution.description}</p>
      <div className="flex flex-wrap gap-1.5 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
        {solution.pages.map((p) => (
          <span key={p.id} className="text-[11px] px-2 py-0.5 rounded-md bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
            {p.label}
          </span>
        ))}
      </div>
    </button>
  );
}

export default function MarketingSolutions() {
  const { user } = useUser();
  const solutions = useMarketingSolutions();
  const { data: campaignSummary, loading: l1 } = useApi(() => marketing.campaigns.summary(), [], { pollingInterval: 120000 });
  const { data: analytics, loading: l2 } = useApi(() => marketing.analytics.summary(), [], { pollingInterval: 120000 });

  const cs = campaignSummary ?? {};
  const an = analytics ?? {};
  const metrics = [
    { label: "Active campaigns", value: fmtNum(cs.active ?? 0), icon: Megaphone, color: "violet" },
    { label: "Revenue from marketing", value: an.totalRevenueFmt ?? fmtMoney(an.totalRevenue), icon: DollarSign, color: "emerald" },
    { label: "People in journeys", value: fmtNum(cs.liveContacts ?? an.liveContacts ?? 0), icon: Users, color: "sky" },
    { label: "Return on spend", value: an.roas != null ? `${an.roas}×` : "—", icon: TrendingUp, color: "amber" },
  ];

  return (
    <div className="space-y-7">
      <Greeting product="Marketing" subtitle="Every marketing solution in one place." />

      <MetricGrid items={metrics} cols={4} loading={(l1 || l2) && !campaignSummary && !analytics} />

      <div>
        <p className="px-1 pb-3 text-[11px] font-semibold uppercase tracking-widest text-slate-400 dark:text-slate-500">
          Solutions
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {solutions.filter((s) => s.isIndustry || canAccessSolution(user, "marketing", s.id))
            .map((s) => <SolutionCard key={s.id} solution={s} />)}
        </div>
      </div>
    </div>
  );
}
