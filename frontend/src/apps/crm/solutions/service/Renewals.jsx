import { useState } from "react";
import { RefreshCw, DollarSign, AlertTriangle, CalendarClock, Pencil } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge";
import { useApi } from "../../../../hooks/useApi";
import { crm } from "../../../../services/api";
import useAction from "../../../../hooks/useAction";
import { SolutionShell, MetricGrid, Section, Loading, Modal, Field, TextInput, PrimaryBtn, GhostBtn, RowBtn, fmtNum } from "../../components/crm-ui";

const HEALTH_VARIANT = { green: "success", yellow: "warning", red: "danger" };
const HEALTH_LABEL = { green: "Healthy", yellow: "Watch", red: "At Risk" };

function RenewalDialog({ renewal, onClose }) {
  const { run, busy } = useAction();
  const [date, setDate] = useState(renewal.renewalDate ?? "");
  const save = async (renewalDate) => { if (await run(() => crm.deals.update(renewal.id, { renewalDate }), "Renewal date saved")) onClose(); };
  return (
    <Modal title="Renewal date" description={`${renewal.name} · ${renewal.arrFmt}`} onClose={onClose}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !date} onClick={() => save(date)}>{busy ? "Saving…" : "Save"}</PrimaryBtn></>}>
      <Field label="Renews on"><TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      {renewal.assumed && <p className="text-xs text-slate-500">Nobody has entered a date yet. This is one year after the deal was won.</p>}
    </Modal>
  );
}

export default function Renewals() {
  const [editing, setEditing] = useState(null);
  const { data: renewals, loading } = useApi(() => crm.renewals.list(), [], { pollingInterval: 60000 });
  const { data: summary } = useApi(() => crm.renewals.summary(), [], { pollingInterval: 60000 });

  const all = renewals ?? [];
  const s = summary ?? {};

  const metrics = [
    { label: "Renewals", value: fmtNum(s.total ?? all.length), icon: RefreshCw, color: "rose" },
    { label: "Contract value", value: s.totalArrFmt ?? "—", icon: DollarSign, color: "emerald" },
    { label: "Due in 30 days", value: fmtNum(s.atRisk ?? 0), icon: AlertTriangle, color: "amber" },
    { label: "Avg Days Left", value: all.length ? `${Math.round(all.reduce((a, r) => a + (r.daysLeft ?? 0), 0) / all.length)}d` : "—", icon: CalendarClock, color: "sky" },
  ];

  return (
    <SolutionShell solutionId="service" title="Renewals" subtitle="Won deals by when their contract renews">
      {editing && <RenewalDialog renewal={editing} onClose={() => setEditing(null)} />}
      <MetricGrid items={metrics} cols={4} loading={loading && all.length === 0} />

      <Section title="Upcoming Renewals" icon={RefreshCw} pad={false}>
        {loading && all.length === 0 ? <Loading table /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  {["Account", "Owner", "Value", "Renewal Date", "Days Left", "Health", ""].map((h) => (
                    <th key={h} className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {all.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-500">No won deals yet. When a deal is won it appears here.</td></tr>
                ) : all.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="px-5 py-3">
                      <div className="font-medium text-slate-900 dark:text-white">{r.account}</div>
                      <div className="text-xs text-slate-400">{r.name}</div>
                    </td>
                    <td className="px-5 py-3 text-slate-500">{r.owner ?? "—"}</td>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-white">{r.arrFmt}</td>
                    <td className="px-5 py-3 text-slate-500 text-xs">{r.renewalDate}{r.assumed && <span className="ml-1.5 text-slate-400">(estimated)</span>}</td>
                    <td className="px-5 py-3">
                      <span className={`text-sm font-semibold ${r.daysLeft < 30 ? "text-rose-600" : r.daysLeft < 60 ? "text-amber-600" : "text-slate-700 dark:text-slate-300"}`}>{r.daysLeft < 0 ? `${-r.daysLeft}d overdue` : `${r.daysLeft}d`}</span>
                    </td>
                    <td className="px-5 py-3"><StatusBadge label={HEALTH_LABEL[r.health] ?? r.health} variant={HEALTH_VARIANT[r.health] ?? "neutral"} dot /></td>
                    <td className="px-5 py-3 text-right"><RowBtn icon={Pencil} label={`Set the renewal date of ${r.name}`} onClick={() => setEditing(r)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </SolutionShell>
  );
}
