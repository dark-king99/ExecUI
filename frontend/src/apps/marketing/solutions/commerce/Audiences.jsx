import { Link } from "react-router-dom";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { SolutionShell, Section, Loading, ErrorNote, Empty, Table, rowCls, cell, fmtMoney, fmtNum } from "../../components/mkt-ui";

export default function Audiences() {
  const { data, loading, error } = useApi(() => marketing.commerce.audiences(), [], { pollingInterval: 120000 });
  const link = <Link to="/marketing/datacloud/segments" className="font-medium text-indigo-600 dark:text-indigo-400">Segments</Link>;
  const rows = [...(data ?? [])].sort((a, b) => b.revenue - a.revenue);
  return (
    <SolutionShell solutionId="commerce" title="Audiences" subtitle="Which groups of people buy, and how much">
      <ErrorNote error={error} />
      <Section pad={false}>
        {loading && !data ? <Loading table /> : rows.length === 0 ? <Empty>No audiences yet. Build one in {link}.</Empty> : (
          <Table columns={["Audience", "People", "Have bought", "Orders", "Revenue", "Per buyer"]}>
            {rows.map((a) => (
              <tr key={a.id} className={rowCls}>
                <td className={cell}><span className="font-medium text-slate-900 dark:text-white">{a.name}</span>{a.description && <span className="block text-xs text-slate-500">{a.description}</span>}</td>
                <td className={cell}>{fmtNum(a.size)}</td>
                <td className={cell}>{fmtNum(a.buyers)}{a.size > 0 && <span className="text-slate-400"> ({Math.round((a.buyers / a.size) * 100)}%)</span>}</td>
                <td className={cell}>{fmtNum(a.orders)}</td>
                <td className={cell}>{fmtMoney(a.revenue)}</td>
                <td className={cell}>{a.buyers ? fmtMoney(a.revenue / a.buyers) : "—"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      {rows.length > 0 && <p className="text-xs text-slate-500">Change who is in an audience in {link}.</p>}
    </SolutionShell>
  );
}
