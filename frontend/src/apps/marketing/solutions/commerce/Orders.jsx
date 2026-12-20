import { useState } from "react";
import { Link } from "react-router-dom";
import { Package, DollarSign, Receipt } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { linkTo } from "../../../../lib/recordLinks";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, Empty, Table, TextInput, rowCls, cell, fmtMoney, fmtNum } from "../../components/mkt-ui";

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");

export default function Orders() {
  const [search, setSearch] = useState("");
  const { data, loading, error } = useApi(() => marketing.commerce.orders(), [], { pollingInterval: 120000 });
  const { data: m } = useApi(() => marketing.commerce.metrics(), [], { pollingInterval: 120000 });
  const q = search.trim().toLowerCase();
  const rows = (data ?? []).filter((o) => !q || [o.number, o.name, o.customer].some((v) => v?.toLowerCase().includes(q)));
  return (
    <SolutionShell solutionId="commerce" title="Orders" subtitle="Deals you won">
      <ErrorNote error={error} />
      <MetricGrid cols={3} loading={loading && !m} items={[
        { label: "Orders", value: fmtNum(m?.totalOrders), icon: Package },
        { label: "Order value", value: fmtMoney(m?.totalRevenue), icon: DollarSign },
        { label: "Average order", value: fmtMoney(m?.avgOrderValue), icon: Receipt },
      ]} />
      <div className="max-w-xs"><TextInput aria-label="Find an order" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find by number, deal or customer" /></div>
      <Section pad={false}>
        {loading && !data ? <Loading table /> : rows.length === 0 ? <Empty>{q ? "No order matches." : "No orders yet. A deal becomes an order when you mark it won in the CRM."}</Empty> : (
          <Table columns={["Order", "Customer", "Source", "Value", "Won"]}>
            {rows.map((o) => (
              <tr key={o.id} className={rowCls}>
                <td className={cell}><Link to={linkTo("deal", o.id)} className="font-medium text-slate-900 hover:underline dark:text-white">{o.name}</Link><span className="block text-xs text-slate-500">{o.number}</span></td>
                <td className={cell}>{o.customer ?? "No contact linked"}</td>
                <td className={cell}>{o.channel}</td>
                <td className={cell}>{fmtMoney(o.value)}</td>
                <td className={cell}>{fmtDate(o.date)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </SolutionShell>
  );
}
