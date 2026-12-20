import { useState } from "react";
import { Vote, ThumbsUp, ThumbsDown, CheckCircle2, Clock, Plus, Trash2, XCircle } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { crm } from "../../../../services/api";
import { useUser } from "../../../../context/UserContext";
import StatusBadge from "../../../../components/ui/StatusBadge";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import { SolutionShell, MetricGrid, Loading, ErrorNote, Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn, RowBtn, Pill, fmtNum, fmtDate } from "../../components/crm-ui";

const STATUS_VARIANT = { approved: "success", under_review: "warning", rejected: "danger" };
const CATEGORIES = ["Governance", "Finance", "Partners", "Policy", "People"];

function ProposeDialog({ onClose }) {
  const { run, busy } = useAction();
  const [form, setForm] = useState({ title: "", description: "", category: "Governance" });
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => { if (await run(() => crm.resolutions.create(form), "Resolution proposed")) onClose(); };
  return (
    <Modal title="Propose a resolution" onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !form.title.trim()} onClick={save}>{busy ? "Saving…" : "Propose"}</PrimaryBtn></>}>
      <Field label="What is being decided?"><TextInput value={form.title} onChange={set("title")} placeholder="Adopt the 2027 reseller terms" /></Field>
      <Field label="Category"><SelectInput value={form.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</SelectInput></Field>
      <Field label="Details">
        <textarea rows={4} value={form.description} onChange={set("description")} placeholder="Background, and what a yes means"
          className="w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40" />
      </Field>
    </Modal>
  );
}

export default function BoardVoting() {
  const { run, busy } = useAction();
  const { user, isAdmin } = useUser();
  const [proposing, setProposing] = useState(false);
  const [removing, setRemoving] = useState(null);
  const { data: resolutions, loading, error } = useApi(() => crm.resolutions.list(), [], { pollingInterval: 120000 });
  const vote = (r, choice) => run(() => crm.resolutions.vote(r.id, choice), "Vote recorded");
  const mayDelete = (r) => isAdmin || r.createdById === (user?.id ?? user?.userId);

  const all = resolutions ?? [];
  const count = (st) => fmtNum(all.filter((r) => r.status === st).length);
  const metrics = [
    { label: "Resolutions", value: fmtNum(all.length), icon: Vote, color: "orange" },
    { label: "Under review", value: count("under_review"), icon: Clock, color: "amber" },
    { label: "Approved", value: count("approved"), icon: CheckCircle2, color: "emerald" },
    { label: "Rejected", value: count("rejected"), icon: XCircle, color: "rose" },
  ];

  return (
    <SolutionShell solutionId="partners" title="Board Voting" subtitle="Propose a decision and record each person's vote"
      actions={<PrimaryBtn onClick={() => setProposing(true)}><Plus size={15} /> Propose</PrimaryBtn>}>
      {proposing && <ProposeDialog onClose={() => setProposing(false)} />}
      {removing && (
        <ConfirmDialog title="Delete this resolution?" onClose={() => setRemoving(null)}
          onConfirm={async () => { await run(() => crm.resolutions.delete(removing.id), "Resolution deleted"); setRemoving(null); }}>
          <p><strong>{removing.title}</strong> and its votes will be removed.</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && all.length === 0} />

      {loading && all.length === 0 ? <Loading rows={4} /> : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {all.map((r) => (
            <div key={r.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-sm flex flex-col">
              <div className="flex items-start justify-between gap-3 mb-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{r.title}</h3>
                <StatusBadge label={(r.status ?? "").replace("_", " ")} variant={STATUS_VARIANT[r.status] ?? "neutral"} />
              </div>
              {r.description && <p className="mb-3 whitespace-pre-line text-xs leading-relaxed text-slate-600 dark:text-slate-300">{r.description}</p>}
              <div className="flex items-center gap-2 text-xs text-slate-400"><Pill>{r.category}</Pill> {fmtDate(r.createdAt)}</div>
              <div className="flex flex-wrap items-center justify-between gap-2 mt-auto pt-3">
                <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1"><ThumbsUp size={13} className="text-slate-400" /> {fmtNum(r.votes)} for</span>
                  <span className="inline-flex items-center gap-1"><ThumbsDown size={13} className="text-slate-400" /> {fmtNum(r.votesAgainst ?? 0)} against</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {r.myVote ? <span className="text-xs text-slate-500">You voted {r.myVote}</span> : r.status === "under_review" && (
                    <>
                      <button type="button" disabled={busy} onClick={() => vote(r, "for")} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 dark:border-slate-700 dark:text-emerald-300 dark:hover:bg-emerald-500/10">Vote for</button>
                      <button type="button" disabled={busy} onClick={() => vote(r, "against")} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-slate-700 dark:text-red-300 dark:hover:bg-red-500/10">Vote against</button>
                    </>
                  )}
                  {mayDelete(r) && <RowBtn icon={Trash2} danger label={`Delete ${r.title}`} onClick={() => setRemoving(r)} />}
                </div>
              </div>
              {r.status === "under_review" && <p className="mt-2 text-[11px] text-slate-400">Decided at {r.quorum} vote{r.quorum === 1 ? "" : "s"} the same way.</p>}
            </div>
          ))}
          {all.length === 0 && <div className="col-span-full py-10 text-center text-sm text-slate-400">No resolutions yet. Propose the first one.</div>}
        </div>
      )}
    </SolutionShell>
  );
}
