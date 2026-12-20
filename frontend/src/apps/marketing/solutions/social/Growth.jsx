import { useMemo, useState } from "react";
import { Users, UserPlus, TrendingUp, Send, Clock, Hash, Award } from "lucide-react";
import { marketing } from "../../../../services/api";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { useToast } from "../../../../components/ui/Toast";
import { SolutionShell, MetricGrid, Section, BarList, Loading, ErrorNote, Empty, TextInput, GhostBtn, fmtNum } from "../../components/mkt-ui";
import { platformMeta } from "./platformMeta";

/** Followers by day. Only days someone recorded are plotted. */
function Trend({ series }) {
  if (series.length < 2) return <Empty>Update your follower counts on at least two days to see the trend.</Empty>;
  const [W, H, pad] = [640, 160, 8];
  const t = series.map((d) => new Date(d.day).getTime());
  const ys = series.map((d) => d.followers);
  const [min, max] = [Math.min(...ys), Math.max(...ys)];
  const x = (i) => pad + ((t[i] - t[0]) / (t.at(-1) - t[0])) * (W - pad * 2);
  const y = (v) => H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full text-indigo-600 dark:text-indigo-400" role="img" aria-label={`Followers went from ${fmtNum(ys[0])} to ${fmtNum(ys.at(-1))}`}>
        <path d={series.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(d.followers).toFixed(1)}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        {series.map((d, i) => <circle key={d.day} cx={x(i)} cy={y(d.followers)} r="3.5" fill="currentColor"><title>{`${d.day}: ${fmtNum(d.followers)}`}</title></circle>)}
      </svg>
      <figcaption className="mt-1 flex justify-between text-xs text-slate-500"><span>{series[0].day}: {fmtNum(ys[0])}</span><span>{series.at(-1).day}: {fmtNum(ys.at(-1))}</span></figcaption>
    </figure>
  );
}

const ENOUGH = 5;
/** Average engagement by weekday and hour, in the viewer's own time. */
function bestTimes(posts) {
  const slots = {};
  for (const p of posts) {
    const key = new Date(p.publishedAt).toLocaleString(undefined, { weekday: "long", hour: "numeric" });
    (slots[key] ??= []).push(p.engagements);
  }
  return Object.entries(slots).map(([label, v]) => ({ label, value: Math.round(v.reduce((a, b) => a + b, 0) / v.length), sub: `${v.length} post${v.length === 1 ? "" : "s"}` })).sort((a, b) => b.value - a.value).slice(0, 4);
}

export default function Growth() {
  const toast = useToast();
  const { run, busy } = useAction();
  const { data: g, loading, error } = useApi(() => marketing.social.growth(), []);
  const [topic, setTopic] = useState("");
  const [tags, setTags] = useState([]);
  const times = useMemo(() => (g && g.measured.length >= ENOUGH ? bestTimes(g.measured) : []), [g]);
  if (!g) return <SolutionShell solutionId="social" title="Growth"><ErrorNote error={error} />{loading && <Loading rows={3} />}</SolutionShell>;
  const suggest = async () => { const r = await run(() => marketing.social.hashtags(topic)); if (r) setTags(r.hashtags); };
  const copy = () => navigator.clipboard.writeText(tags.join(" ")).then(() => toast({ message: "Hashtags copied", type: "success" }), () => {});

  return (
    <SolutionShell solutionId="social" title="Growth" subtitle="How your following is changing, and which posts worked">
      <ErrorNote error={error} />
      <MetricGrid cols={4} items={[
        { label: "Followers", value: fmtNum(g.totalFollowers), icon: Users },
        { label: "Change, 30 days", value: g.netNew == null ? "—" : `${g.netNew > 0 ? "+" : ""}${fmtNum(g.netNew)}${g.growthPct != null ? ` (${g.growthPct}%)` : ""}`, icon: UserPlus },
        { label: "Engagement rate", value: g.engagementRate != null ? `${g.engagementRate}%` : "—", icon: TrendingUp },
        { label: "Posts out", value: fmtNum(g.publishedCount), icon: Send },
      ]} />
      <Section title="Followers" subtitle="Last 30 days" icon={Users}><Trend series={g.series} /></Section>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Section title="Best times to post" subtitle="Average likes, comments and shares by when you posted" icon={Clock}>
          {times.length ? <BarList items={times} format={fmtNum} /> : <Empty>Record the numbers of at least {ENOUGH} posts to see this. You have {g.measured.length}.</Empty>}
        </Section>
        <Section title="Best post" icon={Award}>
          {g.topPost ? (
            <div className="space-y-2">
              <p className="line-clamp-4 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{g.topPost.content}</p>
              <p className="flex items-center gap-2 text-xs text-slate-500">{g.topPost.platforms.map((p) => { const m = platformMeta(p); return <m.Icon key={p} size={14} className={m.color} aria-label={m.name} />; })} {fmtNum(g.topPost.engagements)} likes, comments and shares</p>
            </div>
          ) : <Empty>No numbers recorded yet.</Empty>}
        </Section>
      </div>
      <Section title="Hashtag ideas" subtitle="Suggested by AI. Check them before you use them." icon={Hash}>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); suggest(); }}>
          <TextInput aria-label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic, or leave empty to use your recent posts" />
          <span className="shrink-0"><GhostBtn disabled={busy}>{busy ? "Thinking…" : "Suggest"}</GhostBtn></span>
        </form>
        {tags.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><span>{tags.join(" ")}</span><GhostBtn type="button" onClick={copy}>Copy</GhostBtn></div>}
      </Section>
    </SolutionShell>
  );
}
