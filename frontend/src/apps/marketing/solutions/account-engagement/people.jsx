import { Link } from "react-router-dom";
import { linkTo } from "../../../../lib/recordLinks";
import { Pill, cell, rowCls, Table } from "../../components/mkt-ui";

export const STAGES = ["Prospect", "Engaged", "In a deal", "Customer"];
export const GRADES = { A: ["70 and over", "emerald"], B: ["45 to 69", "sky"], C: ["20 to 44", "amber"], D: ["under 20", "slate"] };

/** People with the reasons for their score written out. */
export function PeopleTable({ people }) {
  return (
    <Table columns={["Person", "Stage", "Grade", "Score", "Why", "Last activity"]}>
      {people.map((p) => (
        <tr key={p.id} className={rowCls}>
          <td className={cell}><Link to={linkTo("contact", p.id)} className="font-medium text-slate-900 hover:underline dark:text-white">{p.name}</Link><span className="block text-xs text-slate-500">{[p.jobTitle, p.company].filter(Boolean).join(", ") || p.email}</span></td>
          <td className={cell}>{p.stage}</td>
          <td className={cell}><Pill color={GRADES[p.grade][1]}>{p.grade}</Pill></td>
          <td className={cell}>{p.score}</td>
          <td className={`${cell} text-xs`}>{p.reasons.length ? p.reasons.map((r) => `${r.label} (${r.points > 0 ? "+" : ""}${r.points})`).join(", ") : "Nothing recorded yet"}</td>
          <td className={cell}>{p.lastActivity ? new Date(p.lastActivity).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—"}</td>
        </tr>
      ))}
    </Table>
  );
}
