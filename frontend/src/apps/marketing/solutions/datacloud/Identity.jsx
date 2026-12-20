import { useDeferredValue, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { linkTo } from "../../../../lib/recordLinks";
import { SolutionShell, Section, Loading, ErrorNote, Empty, Pill, TextInput, fmtMoney } from "../../components/mkt-ui";

const when = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function Block({ title, children, none }) {
  return <div><h4 className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">{title}</h4>{none ? <p className="text-sm text-slate-400">{none}</p> : <ul className="space-y-1 text-sm text-slate-700 dark:text-slate-200">{children}</ul>}</div>;
}

function Profile({ id, onOpen }) {
  const { data: p, error } = useApi(() => marketing.profiles.get(id), [id]);
  if (!p) return error ? <ErrorNote error={error} /> : <Loading rows={2} />;
  const facts = [["Email", p.email], ["Phone", p.phone], ["Company", p.company], ["Job title", p.jobTitle], ["In the CRM since", when(p.firstSeen)], ["Bought", fmtMoney(p.revenue)]];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-slate-900 dark:text-white">{p.name}</h3>
        <Pill>{p.stage}</Pill><Pill>Score {p.score}, grade {p.grade}</Pill>
        <Link to={linkTo("contact", p.id)} className="ml-auto text-sm font-medium text-indigo-600 dark:text-indigo-400">Open in the CRM</Link>
      </div>
      {p.duplicates.length > 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
          Possibly the same person: {p.duplicates.map((d, i) => <span key={d.id}>{i > 0 && ", "}<button type="button" className="underline" onClick={() => onOpen(d.id)}>{d.name} ({d.email})</button></span>)}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{facts.map(([l, v]) => <div key={l} className="min-w-0"><dt className="text-xs text-slate-500">{l}</dt><dd className="truncate text-sm text-slate-900 dark:text-white">{v || "—"}</dd></div>)}</dl>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Block title="Consent" none={!p.consents.length && "None recorded"}>{p.consents.map((c) => <li key={c.channel}><span className="capitalize">{c.channel}</span>: {c.status}, {when(c.updatedAt)}{(c.evidence || c.source) && <span className="block text-xs text-slate-500">{c.evidence || c.source}</span>}</li>)}</Block>
        <Block title="Why this score" none={!p.reasons.length && "Nothing recorded yet"}>{p.reasons.map((r) => <li key={r.label}>{r.label} ({r.points > 0 ? "+" : ""}{r.points})</li>)}</Block>
        <Block title="Deals" none={!p.deals.length && "None"}>{p.deals.map((d) => <li key={d.id}><Link to={linkTo("deal", d.id)} className="hover:underline">{d.name}</Link>, {fmtMoney(d.value)}, {d.status === "active" ? "open" : d.status}</li>)}</Block>
        <Block title="Support tickets" none={!p.tickets.length && "None"}>{p.tickets.map((t) => <li key={t.id}><Link to={linkTo("case", t.id)} className="hover:underline">{t.subject}</Link>, {t.status.replace("_", " ")}</li>)}</Block>
        <Block title="Segments" none={!p.audiences.length && "Not added to any by hand"}>{p.audiences.map((a) => <li key={a.id}>{a.name}</li>)}</Block>
        <Block title="Journeys" none={!p.journeys.length && "None"}>{p.journeys.map((j, i) => <li key={i}>{j.name}, {j.status}</li>)}</Block>
      </div>
      <Block title="History">{p.timeline.map((t, i) => <li key={i} className="flex gap-3"><span className="w-28 shrink-0 text-xs leading-5 text-slate-500">{when(t.at)}</span><span>{t.what}</span></li>)}</Block>
    </div>
  );
}

export default function Identity() {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const q = useDeferredValue(query.trim());
  const { data, loading, error } = useApi(() => marketing.profiles.search({ q }), [q]);
  const list = data ?? [];
  return (
    <SolutionShell solutionId="datacloud" title="Customer Profiles" subtitle="Everything known about one person, in one place">
      <ErrorNote error={error} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <Section pad={false}>
          <div className="border-b border-slate-100 p-4 dark:border-slate-800"><TextInput aria-label="Find a person" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, email or company" /></div>
          {loading && !data ? <div className="p-4"><Loading table rows={3} /></div> : list.length === 0 ? <Empty>{q ? "No one matches." : "No contacts yet."}</Empty> : (
            <ul className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {list.map((p) => (
                <li key={p.id}>
                  <button type="button" aria-pressed={selected === p.id} onClick={() => setSelected(p.id)} className={`w-full px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/40 ${selected === p.id ? "bg-slate-100 dark:bg-slate-800" : ""}`}>
                    <span className="flex justify-between gap-2 text-sm"><span className="truncate font-medium text-slate-900 dark:text-white">{p.name}</span><span className="text-slate-500">{p.score}</span></span>
                    <span className="block truncate text-xs text-slate-500">{p.email}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section className="lg:col-span-2">{selected ? <Profile key={selected} id={selected} onOpen={setSelected} /> : <Empty>Choose a person to see their profile.</Empty>}</Section>
      </div>
    </SolutionShell>
  );
}
