import { useState } from "react";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { SolutionShell, Section, Loading, ErrorNote, Empty, Filters, TextInput, GhostBtn, fmtNum } from "../../components/mkt-ui";
import { PeopleTable, STAGES } from "./people";

const PAGE = 50;
export default function Prospects() {
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const { data, loading, error } = useApi(() => marketing.people.list(), [], { pollingInterval: 120000 });
  const all = data?.people ?? [];
  const q = search.trim().toLowerCase();
  const rows = all.filter((p) => (stage === "all" || p.stage === stage) && (!q || [p.name, p.email, p.company].some((v) => v?.toLowerCase().includes(q))));
  return (
    <SolutionShell solutionId="account-engagement" title="Prospects" subtitle="Every contact, most engaged first">
      <ErrorNote error={error} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full max-w-72"><TextInput aria-label="Find a person" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find by name, email or company" /></div>
        <Filters value={stage} onChange={setStage} items={[{ id: "all", label: "All", count: all.length }, ...STAGES.map((s) => ({ id: s, label: s, count: all.filter((p) => p.stage === s).length }))]} />
      </div>
      <Section pad={false}>
        {loading && !data ? <Loading table /> : rows.length === 0 ? <Empty>{all.length ? "No one matches." : "No contacts yet. Add them in the CRM or bring them in through Data Streams."}</Empty> : <PeopleTable people={rows.slice(0, shown)} />}
      </Section>
      {rows.length > shown && <GhostBtn onClick={() => setShown((n) => n + PAGE)}>Show more ({fmtNum(rows.length - shown)} left)</GhostBtn>}
      {data && data.total > all.length && <p className="text-xs text-slate-500">Showing the {fmtNum(all.length)} most recently added of {fmtNum(data.total)} contacts.</p>}
    </SolutionShell>
  );
}
