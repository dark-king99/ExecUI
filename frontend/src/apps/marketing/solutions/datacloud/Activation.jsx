import { Link } from "react-router-dom";
import { Download } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { marketing } from "../../../../services/api";
import { SolutionShell, Section, Loading, ErrorNote, Empty, GhostBtn, Table, rowCls, cell, fmtNum } from "../../components/mkt-ui";

const linkCls = "font-medium text-indigo-600 dark:text-indigo-400";

export default function Activation() {
  const { run, busy } = useAction();
  const { data, loading, error } = useApi(() => marketing.audiences.activation(), [], { pollingInterval: 120000 });
  const rows = data ?? [];
  return (
    <SolutionShell solutionId="datacloud" title="Use & Export" subtitle="Where each segment is used, and files for your ad accounts">
      <ErrorNote error={error} />
      <Section pad={false}>
        {loading && !data ? <Loading table /> : rows.length === 0 ? <Empty>No segments yet. Build one in <Link to="/marketing/datacloud/segments" className={linkCls}>Segments</Link>.</Empty> : (
          <Table columns={["Segment", "People", "Agreed to marketing", "Used by", ""]}>
            {rows.map((a) => (
              <tr key={a.id} className={rowCls}>
                <td className={`${cell} font-medium`}>{a.name}</td>
                <td className={cell}>{fmtNum(a.size)}</td>
                <td className={cell}>{fmtNum(a.sendable)}</td>
                <td className={cell}>{a.usedBy.length ? a.usedBy.map((u, i) => <Link key={i} to={u.path} className="block hover:underline">{u.name} <span className="text-xs text-slate-500">{u.kind.toLowerCase()}, {u.status}</span></Link>) : <span className="text-slate-400">Not used yet</span>}</td>
                <td className={cell}><div className="flex justify-end"><GhostBtn disabled={busy || !a.sendable} onClick={() => run(() => marketing.audiences.exportCsv(a.id), "File downloaded")}><Download size={14} /> Download</GhostBtn></div></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      <p className="max-w-2xl text-xs text-slate-500 dark:text-slate-400">
        To advertise to a segment, download it and upload the file as a customer list in Google Ads, Meta or LinkedIn. The file holds only people who agreed to marketing. Each download is recorded in the audit log. To send email, choose the segment in <Link to="/marketing/engagement/email" className={linkCls}>Email Studio</Link>.
      </p>
    </SolutionShell>
  );
}
