import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, DollarSign, TrendingUp, Phone, CalendarPlus } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { crm, marketing } from "../../../../services/api";
import { linkTo } from "../../../../lib/recordLinks";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, Empty, Filters, Table, RowBtn, Modal, Field, TextInput, PrimaryBtn, GhostBtn, rowCls, cell, fmtMoney, fmtNum } from "../../components/mkt-ui";

const GROUPS = {
  atRisk: { label: "At risk", about: "Customers whose renewal is close or passed, or who have more than one warning sign.", task: "Check in with" },
  upsell: { label: "May buy more", about: "Customers who were active in the last 30 days and have no open deal.", task: "Offer more to" },
  ready: { label: "Ready for a call", about: "People who haven't bought yet, have no open deal, and score 45 or more.", task: "Call" },
};

function TaskDialog({ person, group, onClose }) {
  const { run, busy } = useAction();
  const [title, setTitle] = useState(`${GROUPS[group].task} ${person.name}`);
  const [due, setDue] = useState(() => { const d = new Date(Date.now() + 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const save = async () => {
    const ok = await run(() => crm.tasks.create({ title, dueDate: new Date(`${due}T09:00`).toISOString(), task_type: "call", priority: group === "atRisk" ? "high" : "medium", relatedCustomerName: person.name }), "Task added to your CRM activities");
    if (ok) onClose();
  };
  return (
    <Modal title="Add a follow-up" description={person.reasons.join(". ")} onClose={onClose}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !title.trim() || !due} onClick={save}>{busy ? "Adding…" : "Add task"}</PrimaryBtn></>}>
      <Field label="Task"><TextInput value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Due"><TextInput type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
    </Modal>
  );
}

export default function Predictive() {
  const [group, setGroup] = useState("atRisk");
  const [person, setPerson] = useState(null);
  const { data: s, loading, error } = useApi(() => marketing.people.signals(), [], { pollingInterval: 120000 });
  const list = s?.[group] ?? [];
  return (
    <SolutionShell solutionId="einstein" title="Customer Signals" subtitle="Worked out from deals, renewals, tickets and activity. Every person shows why.">
      {person && <TaskDialog person={person} group={group} onClose={() => setPerson(null)} />}
      <ErrorNote error={error} />
      <MetricGrid cols={4} loading={loading && !s} items={[
        { label: "At risk", value: fmtNum(s?.counts.atRisk), icon: AlertTriangle },
        { label: "Revenue at risk", value: fmtMoney(s?.atRiskValue), icon: DollarSign },
        { label: "May buy more", value: fmtNum(s?.counts.upsell), icon: TrendingUp },
        { label: "Ready for a call", value: fmtNum(s?.counts.ready), icon: Phone },
      ]} />
      <Filters value={group} onChange={setGroup} items={Object.entries(GROUPS).map(([id, g]) => ({ id, label: g.label, count: s?.counts[id] }))} />
      <Section title={GROUPS[group].label} subtitle={GROUPS[group].about} pad={false}>
        {!s ? !error && <Loading table /> : list.length === 0 ? <Empty>No one here right now.</Empty> : (
          <Table columns={["Person", "Why", "Bought", "Score", ""]}>
            {list.map((p) => (
              <tr key={p.id} className={rowCls}>
                <td className={cell}><Link to={linkTo("contact", p.id)} className="font-medium text-slate-900 hover:underline dark:text-white">{p.name}</Link><span className="block text-xs text-slate-500">{p.company || p.email}</span></td>
                <td className={cell}>{p.reasons.join(". ")}</td>
                <td className={cell}>{p.value ? fmtMoney(p.value) : "—"}</td>
                <td className={cell}>{p.score}</td>
                <td className={cell}><RowBtn icon={CalendarPlus} label={`Add a follow-up for ${p.name}`} onClick={() => setPerson(p)} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </SolutionShell>
  );
}
