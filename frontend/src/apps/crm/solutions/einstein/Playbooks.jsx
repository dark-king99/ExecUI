import { BookOpen, Layers, Play, Zap } from "lucide-react";
import { crm } from "../../../../services/api";
import { fmtNum } from "../../components/crm-ui";
import PlanBoard from "../../components/PlanBoard";

const metrics = (all) => [
  { label: "Playbooks", value: fmtNum(all.length), icon: BookOpen, color: "teal" },
  { label: "Active", value: fmtNum(all.filter((p) => p.active).length), icon: Zap, color: "emerald" },
  { label: "Times run", value: fmtNum(all.reduce((s, p) => s + (p.runs ?? 0), 0)), icon: Play, color: "violet" },
  { label: "Total steps", value: fmtNum(all.reduce((s, p) => s + (p.steps ?? 0), 0)), icon: Layers, color: "amber" },
];

export default function Playbooks() {
  return (
    <PlanBoard solutionId="einstein" title="Playbooks" noun="Playbook" api={crm.playbooks} withCategory optional
      subtitle="The steps your team follows every time. Run one to create its tasks."
      startLabel="Run this playbook" onStart={crm.playbooks.run} metrics={metrics}
      usage={(p) => `run ${fmtNum(p.runs ?? 0)} time${p.runs === 1 ? "" : "s"}`} deleteNote="Tasks it already created stay." />
  );
}
