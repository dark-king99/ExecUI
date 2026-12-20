import { useState } from "react";
import { PieChart, Plus, Users, Filter, Trash2 } from "lucide-react";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { marketing } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, Empty, Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn, RowBtn, Pill, Table, rowCls, cell, fmtNum } from "../../components/mkt-ui";
import { AUDIENCE_STATE, MembersDialog, RulesDialog } from "../../components/audiences";

function NewSegment({ onClose, onCreated }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ name: "", kind: "dynamic", description: "" });
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => { const a = await run(() => marketing.audiences.create(f)); if (a) onCreated(a); };
  return (
    <Modal title="New segment" onClose={onClose} footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !f.name.trim()} onClick={save}>{busy ? "Creating…" : "Next"}</PrimaryBtn></>}>
      <Field label="Name"><TextInput value={f.name} onChange={set("name")} placeholder="Clicked in the last 30 days" /></Field>
      <Field label="Who is in it"><SelectInput value={f.kind} onChange={set("kind")}><option value="dynamic">People who match rules</option><option value="static">People I pick</option></SelectInput></Field>
      <Field label="Description (optional)"><TextInput value={f.description} onChange={set("description")} /></Field>
    </Modal>
  );
}

export default function Segments() {
  const { run } = useAction();
  const { data, loading, error } = useApi(() => marketing.audiences.list(), [], { pollingInterval: 60000 });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const all = data ?? [];
  const Editor = editing?.kind === "static" ? MembersDialog : RulesDialog;
  return (
    <SolutionShell solutionId="datacloud" title="Segments" subtitle="Groups of contacts for email, journeys and ads, counted live"
      actions={<PrimaryBtn onClick={() => setCreating(true)}><Plus size={15} /> New segment</PrimaryBtn>}>
      {creating && <NewSegment onClose={() => setCreating(false)} onCreated={(a) => { setCreating(false); setEditing(a); }} />}
      {editing && <Editor audience={editing} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmDialog title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)} onConfirm={async () => { await run(() => marketing.audiences.delete(removing.id), "Segment deleted"); setRemoving(null); }}>
          <p>The contacts stay in your CRM.</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      <MetricGrid cols={3} loading={loading && !data} items={[
        { label: "Segments", value: fmtNum(all.length), icon: PieChart },
        { label: "Ready to use", value: fmtNum(all.filter((a) => a.state === "ready").length), icon: Users },
        { label: "Kept up to date by rules", value: fmtNum(all.filter((a) => a.kind === "dynamic" && a.definition).length), icon: Filter },
      ]} />
      <Section pad={false}>
        {loading && !data ? <Loading table /> : all.length === 0 ? <Empty>No segments yet.</Empty> : (
          <Table columns={["Segment", "People", "Kept by", "Status", ""]}>
            {all.map((a) => {
              const [label, color] = AUDIENCE_STATE[a.state] ?? AUDIENCE_STATE.empty;
              return (
                <tr key={a.id} className={rowCls}>
                  <td className={cell}><span className="font-medium text-slate-900 dark:text-white">{a.name}</span>{a.description && <span className="block text-xs text-slate-500">{a.description}</span>}</td>
                  <td className={cell}>{fmtNum(a.size)}</td>
                  <td className={cell}>{a.kind === "static" ? "Hand" : "Rules"}</td>
                  <td className={cell}><Pill color={color}>{label}</Pill></td>
                  <td className={cell}>
                    <div className="flex items-center justify-end gap-1">
                      <GhostBtn onClick={() => setEditing(a)}>{a.kind === "static" ? "Edit people" : "Edit rules"}</GhostBtn>
                      <RowBtn icon={Trash2} danger label={`Delete ${a.name}`} onClick={() => setRemoving(a)} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Section>
    </SolutionShell>
  );
}
