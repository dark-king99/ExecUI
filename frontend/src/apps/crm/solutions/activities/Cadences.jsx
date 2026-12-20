import { Repeat, Layers, Users, Zap } from "lucide-react";
import { crm } from "../../../../services/api";
import { fmtNum } from "../../components/crm-ui";
import PlanBoard from "../../components/PlanBoard";

const metrics = (all) => [
  { label: "Cadences", value: fmtNum(all.length), icon: Repeat, color: "indigo" },
  { label: "Active", value: fmtNum(all.filter((s) => s.active).length), icon: Zap, color: "emerald" },
  { label: "Deals added", value: fmtNum(all.reduce((s, x) => s + (x.enrolled ?? 0), 0)), icon: Users, color: "amber" },
  { label: "Total steps", value: fmtNum(all.reduce((s, x) => s + (x.steps ?? 0), 0)), icon: Layers, color: "sky" },
];

export default function Cadences() {
  return (
    <PlanBoard solutionId="activities" title="Cadences" noun="Cadence" api={crm.sequences}
      subtitle="Planned outreach. Add a deal and every step is put on its owner's task list with a due date."
      startLabel="Add a deal to this cadence" onStart={crm.sequences.enroll} metrics={metrics}
      usage={(c) => `${fmtNum(c.enrolled)} deal${c.enrolled === 1 ? "" : "s"}`} deleteNote="Tasks it already created stay." />
  );
}
