import { ShoppingCart, DollarSign, Package, Receipt } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import { marketing } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, BarList, Loading, fmtMoney, fmtNum } from "../../components/mkt-ui";

export default function Overview() {
  const { data: metricsData, loading } = useApi(() => marketing.commerce.metrics(), [], { pollingInterval: 120000 });
  const m = metricsData ?? {};
  const matrix = m.channelMatrix ?? [];

  const metrics = [
    { label: "Revenue", value: m.totalRevenueFmt ?? fmtMoney(m.totalRevenue), icon: DollarSign, color: "rose" },
    { label: "Orders", value: fmtNum(m.totalOrders ?? 0), icon: Package, color: "violet" },
    { label: "Average order", value: fmtMoney(m.avgOrderValue), icon: Receipt, color: "amber" },
    { label: "Sources", value: matrix.length, icon: ShoppingCart, color: "sky" },
  ];

  return (
    <SolutionShell solutionId="commerce" title="Commerce Overview" subtitle="Won deals, by where they came from">
      <MetricGrid items={metrics} cols={4} loading={loading && !metricsData} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Section title="Revenue by source" icon={DollarSign}>
          {loading && !metricsData ? <Loading rows={3} /> : <BarList items={matrix.map((c) => ({ label: c.channel, value: c.revenue }))} color="rose" format={fmtMoney} />}
        </Section>
        <Section title="Orders by source" icon={Package}>
          {loading && !metricsData ? <Loading rows={3} /> : <BarList items={matrix.map((c) => ({ label: c.channel, value: c.orders }))} color="violet" format={fmtNum} />}
        </Section>
      </div>
    </SolutionShell>
  );
}
