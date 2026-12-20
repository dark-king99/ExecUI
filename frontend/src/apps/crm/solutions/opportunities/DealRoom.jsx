import { useState } from "react";
import { GitBranch, Search, Clock, ListChecks, History, Plus, Paperclip, Pencil, Check } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import useRecordParam from "../../../../hooks/useRecordParam";
import { crm } from "../../../../services/api";
import { SolutionShell, Section, Loading, Pill, GhostBtn, fmtDate } from "../../components/crm-ui";
import DealDialog from "../../components/DealDialog";
import Attachments from "../../../../components/Attachments";

export default function DealRoom() {
  const { run, busy: adding } = useAction();
  const [selected, setSelected] = useRecordParam("open");
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState("timeline");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const { data: deals, loading } = useApi(() => crm.deals.list(), [], { pollingInterval: 60000 });
  const { data: timeline } = useApi(() => (selected ? crm.deals.timeline(selected) : Promise.resolve(null)), [selected]);
  const { data: tasks } = useApi(() => (selected ? crm.deals.tasks(selected) : Promise.resolve(null)), [selected]);
  const { data: audit } = useApi(() => (selected ? crm.deals.auditTrail(selected) : Promise.resolve(null)), [selected]);
  const addTask = async () => { if (await run(() => crm.deals.createTask(selected, { title: taskTitle.trim(), dueDate: taskDue || null }), "Task added")) { setTaskTitle(""); setTaskDue(""); } };
  const tick = (t) => run(() => crm.tasks.update(t.id, { status: t.status === "completed" ? "pending" : "completed" }), t.status === "completed" ? "Task reopened" : "Task done");

  const all = deals ?? [];
  const deal = all.find((d) => d.id === selected);
  const TABS = [{ id: "timeline", label: "Timeline", icon: Clock }, { id: "tasks", label: "Tasks", icon: ListChecks }, { id: "files", label: "Files", icon: Paperclip }, { id: "audit", label: "Audit", icon: History }];

  return (
    <SolutionShell solutionId="opportunities" title="Deal Room" subtitle="Everything about a single deal: timeline, tasks, and audit trail">
      {editing && deal && <DealDialog deal={deal} onClose={() => setEditing(false)} onDeleted={() => setSelected(null)} />}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Section title="Deals" icon={Search} className="lg:col-span-1" pad={false}>
          {loading && all.length === 0 ? <div className="p-4"><Loading rows={3} /></div> : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[32rem] overflow-y-auto">
              {all.length === 0 ? <div className="py-10 text-center text-sm text-slate-400">No deals.</div> : all.map((d) => (
                <button key={d.id} onClick={() => setSelected(d.id)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition ${selected === d.id ? "bg-violet-50/50 dark:bg-violet-500/5" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-white truncate">{d.name}</span>
                    <span className="text-xs font-semibold text-violet-600 dark:text-violet-400 shrink-0">{d.value}</span>
                  </div>
                  <div className="text-xs text-slate-400 truncate">{d.stage} · {d.account}</div>
                </button>
              ))}
            </div>
          )}
        </Section>

        <Section title={deal?.name ?? "Deal Detail"} subtitle={deal ? [deal.stage, deal.value, deal.status === "active" && `${deal.probability}% chance`, deal.owner, deal.closeDate && `${deal.status === "active" ? "expected" : "closed"} ${deal.closeDate}`, deal.closeReason].filter(Boolean).join(" · ") : "Select a deal to open the deal room"}
          actions={deal && <GhostBtn onClick={() => setEditing(true)}><Pencil size={14} /> Edit deal</GhostBtn>} icon={GitBranch} className="lg:col-span-2">
          {!deal ? (
            <div className="py-12 text-center text-sm text-slate-400">Choose a deal on the left.</div>
          ) : (
            <>
              <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 mb-4">
                {TABS.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button key={t.id} onClick={() => setTab(t.id)} className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition ${tab === t.id ? "text-violet-600 dark:text-violet-400 border-current" : "text-slate-500 border-transparent hover:text-slate-700"}`}>
                      <Icon size={14} /> {t.label}
                    </button>
                  );
                })}
              </div>

              {tab === "files" && <Attachments entityType="deal" entityId={selected} />}

              {tab === "timeline" && (
                <div className="space-y-3">
                  {(timeline ?? []).map((t, i) => (
                    <div key={i} className="flex items-start gap-2 text-sm">
                      <span className="h-2 w-2 rounded-full bg-violet-500 mt-1.5 shrink-0" />
                      <div><p className="text-slate-700 dark:text-slate-200">{t.description}</p><p className="text-[11px] text-slate-400">{[fmtDate(t.timestamp), t.author].filter(Boolean).join(" · ")}</p></div>
                    </div>
                  ))}
                  {(!timeline || timeline.length === 0) && <div className="py-6 text-center text-sm text-slate-400">No timeline events.</div>}
                </div>
              )}

              {tab === "tasks" && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="Add a task…" className="flex-1 text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40" />
                    <input type="date" aria-label="Due date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} className="text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white" />
                    <button onClick={addTask} disabled={adding || !taskTitle.trim()} className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white transition"><Plus size={14} /> Add</button>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(tasks ?? []).map((t) => (
                      <div key={t.id} className="py-2.5 flex items-center justify-between gap-2">
                        <button type="button" onClick={() => tick(t)} aria-label={t.status === "completed" ? `Reopen ${t.title}` : `Mark ${t.title} done`}
                          className={`h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 ${t.status === "completed" ? "bg-emerald-500 border-emerald-500" : "border-slate-300 dark:border-slate-600 hover:border-teal-500"}`}>
                          {t.status === "completed" && <Check size={12} className="text-white" />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className={`text-sm truncate ${t.status === "completed" ? "line-through text-slate-400" : "text-slate-800 dark:text-slate-200"}`}>{t.title}</div>
                          <div className="text-xs text-slate-400">{t.assignee ?? "Unassigned"}{t.dueDate && ` · due ${fmtDate(t.dueDate)}`}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {t.priority && <Pill color={t.priority === "high" ? "rose" : t.priority === "medium" ? "amber" : "slate"}>{t.priority}</Pill>}
                          <StatusBadge label={t.status} variant={t.status === "completed" ? "success" : "neutral"} />
                        </div>
                      </div>
                    ))}
                    {(!tasks || tasks.length === 0) && <div className="py-6 text-center text-sm text-slate-400">No tasks yet.</div>}
                  </div>
                </div>
              )}

              {tab === "audit" && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(audit ?? []).map((a) => (
                    <div key={a.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm text-slate-800 dark:text-slate-200"><span className="font-medium capitalize">{String(a.action).replace(/_/g, " ")}</span> {a.actor && <span className="text-slate-400">· {a.actor}</span>}</div>
                        {a.detail && <div className="text-xs text-slate-400 truncate">{a.detail}</div>}
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0">{fmtDate(a.createdAt)}</span>
                    </div>
                  ))}
                  {(!audit || audit.length === 0) && <div className="py-6 text-center text-sm text-slate-400">No audit history.</div>}
                </div>
              )}
            </>
          )}
        </Section>
      </div>
    </SolutionShell>
  );
}
