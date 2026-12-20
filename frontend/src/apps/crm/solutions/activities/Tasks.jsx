import { useState, useMemo } from "react";
import { ListChecks, Plus, Check, CircleDot, AlarmClock, Pencil, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { crm } from "../../../../services/api";
import { useUser } from "../../../../context/UserContext";
import { linkTo } from "../../../../lib/recordLinks";
import StatusBadge from "../../../../components/ui/StatusBadge";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import PersonSelect from "../../components/PersonSelect";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn, RowBtn, Pill, fmtNum, fmtDate } from "../../components/crm-ui";
import useRecordFocus from "../../../../hooks/useRecordFocus";

const PRIORITY_COLOR = { high: "rose", medium: "amber", low: "slate" };
const STATUSES = [["pending", "Pending"], ["in_progress", "In progress"], ["completed", "Completed"]];
const TYPES = [["follow_up", "Follow up"], ["call", "Call"], ["email", "Email"], ["meeting", "Meeting"], ["review", "Review"]];
const FILTERS = [["all", "All"], ["mine", "Mine"], ["overdue", "Overdue"], ...STATUSES];
const day = (d) => (d ? String(d).slice(0, 10) : "");
const isOverdue = (t) => t.status !== "completed" && t.dueDate && day(t.dueDate) < new Date().toISOString().slice(0, 10);

function TaskDialog({ task, onClose }) {
  const { run, busy } = useAction();
  const [error, setError] = useState(null);
  const [form, setForm] = useState(() => ({
    title: task?.title ?? "", priority: task?.priority ?? "medium", dueDate: day(task?.dueDate),
    status: task?.status ?? "pending", task_type: task?.task_type ?? "follow_up", userId: task?.assigneeId,
  }));
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => {
    if (!form.title.trim()) return setError("Say what needs doing.");
    const body = { ...form, dueDate: form.dueDate || null };
    if (await run(() => (task ? crm.tasks.update(task.id, body) : crm.tasks.create(body)), task ? "Changes saved" : "Task created")) onClose();
  };
  return (
    <Modal title={task ? "Edit task" : "New task"} onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy} onClick={save}>{busy ? "Saving…" : task ? "Save" : "Create"}</PrimaryBtn></>}>
      {error && <p role="alert" className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{error}</p>}
      <Field label="Task"><TextInput value={form.title} onChange={set("title")} placeholder="Follow up with Acme Corp" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <PersonSelect label="Assigned to" value={form.userId} onChange={(v) => setForm((p) => ({ ...p, userId: v }))} />
        <Field label="Due date"><TextInput type="date" value={form.dueDate} onChange={set("dueDate")} /></Field>
        <Field label="Priority"><SelectInput value={form.priority} onChange={set("priority")}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></SelectInput></Field>
        <Field label="Type"><SelectInput value={form.task_type} onChange={set("task_type")}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectInput></Field>
        {task && <Field label="Status"><SelectInput value={form.status} onChange={set("status")}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectInput></Field>}
      </div>
    </Modal>
  );
}

export default function Tasks() {
  // A task followed from global search lands on its row.
  const focus = useRecordFocus();
  const { run } = useAction();
  const { user } = useUser();
  const me = user?.id ?? user?.userId;
  const [filter, setFilter] = useState("all");
  const [dialog, setDialog] = useState(null); // { task } to edit, {} for a new one
  const [removing, setRemoving] = useState(null);
  const { data: tasks, loading, error } = useApi(() => crm.tasks.list(), [], { pollingInterval: 60000 });

  const all = useMemo(() => tasks ?? [], [tasks]);
  const filtered = useMemo(() => all.filter((t) => (
    filter === "all" ? true : filter === "mine" ? t.assigneeId === me && t.status !== "completed" : filter === "overdue" ? isOverdue(t) : t.status === filter
  )), [all, filter, me]);
  const toggle = (t) => run(() => crm.tasks.update(t.id, { status: t.status === "completed" ? "pending" : "completed" }), t.status === "completed" ? "Task reopened" : "Task done");

  const metrics = [
    { label: "Total Tasks", value: fmtNum(all.length), icon: ListChecks, color: "indigo" },
    { label: "Open", value: fmtNum(all.filter((t) => t.status !== "completed").length), icon: CircleDot, color: "amber" },
    { label: "Overdue", value: fmtNum(all.filter(isOverdue).length), icon: AlarmClock, color: "rose" },
    { label: "Completed", value: fmtNum(all.filter((t) => t.status === "completed").length), icon: Check, color: "emerald" },
  ];

  return (
    <SolutionShell solutionId="activities" title="Tasks" subtitle="Every follow-up and to-do across your accounts"
      actions={<PrimaryBtn onClick={() => setDialog({})}><Plus size={15} /> New task</PrimaryBtn>}>
      {dialog && <TaskDialog task={dialog.task} onClose={() => setDialog(null)} />}
      {removing && (
        <ConfirmDialog title="Delete this task?" confirmLabel="Delete task" onClose={() => setRemoving(null)}
          onConfirm={async () => { await run(() => crm.tasks.delete(removing.id), "Task deleted"); setRemoving(null); }}>
          <p><strong>{removing.title}</strong> will be removed. If it was done, tick it off instead so it stays in the deal&apos;s history.</p>
        </ConfirmDialog>
      )}

      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && all.length === 0} />

      <Section title="Task List" icon={ListChecks} pad={false}>
        <div className="flex flex-wrap gap-1.5 px-5 pt-3">
          {FILTERS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={`text-xs px-2.5 py-1 rounded-full border transition ${filter === id ? "bg-teal-600 text-white border-teal-600" : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-400"}`}>{label}</button>
          ))}
        </div>
        {loading && all.length === 0 ? <Loading table /> : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 mt-2">
            {filtered.length === 0 ? <div className="py-10 text-center text-sm text-slate-400">{all.length ? "Nothing here." : "No tasks yet."}</div> : filtered.map((t) => {
              const done = t.status === "completed";
              return (
                <div key={t.id} data-record-id={t.id} className={focus.className(t.id, "px-5 py-3 flex items-center gap-3")}>
                  <button type="button" onClick={() => toggle(t)} aria-label={done ? `Reopen ${t.title}` : `Mark ${t.title} done`}
                    className={`h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 transition ${done ? "bg-emerald-500 border-emerald-500" : "border-slate-300 dark:border-slate-600 hover:border-teal-500"}`}>
                    {done && <Check size={12} className="text-white" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => setDialog({ task: t })} className={`text-sm font-medium text-left hover:underline ${done ? "line-through text-slate-400" : "text-slate-900 dark:text-white"}`}>{t.title}</button>
                    <div className="text-xs text-slate-400">
                      {t.assignee ?? "Unassigned"}
                      {t.dueDate && <span className={isOverdue(t) ? "text-rose-600 dark:text-rose-400" : ""}> · due {fmtDate(`${day(t.dueDate)}T12:00:00`)}</span>}
                      {t.dealId && <> · <Link to={linkTo("deal", t.dealId)} className="hover:underline">{t.deal}</Link></>}
                    </div>
                  </div>
                  {t.priority && <Pill color={PRIORITY_COLOR[t.priority]}>{t.priority}</Pill>}
                  <StatusBadge label={t.status?.replace("_", " ")} variant={done ? "success" : t.status === "in_progress" ? "info" : "neutral"} />
                  <div className="shrink-0">
                    <RowBtn icon={Pencil} label={`Edit ${t.title}`} onClick={() => setDialog({ task: t })} />
                    <RowBtn icon={Trash2} danger label={`Delete ${t.title}`} onClick={() => setRemoving(t)} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </SolutionShell>
  );
}
