/**
 * The step editor shared by cadences and playbooks, and the dialog that puts a
 * deal through one. Each step becomes a real task for the deal's owner.
 */
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { crm } from "../../../services/api";
import { useApi } from "../../../hooks/useApi";
import useAction from "../../../hooks/useAction";
import { Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn } from "./crm-ui";
import { isClosed } from "./deals";

const TYPES = [["call", "Call"], ["email", "Email"], ["meeting", "Meeting"], ["follow_up", "Follow up"], ["review", "Review"]];
export const CATEGORIES = ["Sales", "Onboarding", "Growth", "Retention", "Success"];
const input = "text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40";

/** item: the cadence or playbook being edited, or null. api: crm.sequences or crm.playbooks. */
export function PlanDialog({ noun, item, api, withCategory = false, onClose }) {
  const { run, busy } = useAction();
  const [error, setError] = useState(null);
  const [form, setForm] = useState(() => ({
    name: item?.name ?? "", description: item?.description ?? "", category: item?.category ?? "Sales", active: item?.active ?? true,
    stepList: (item?.stepList?.length ? item.stepList : [{ title: "", type: "call", day: 0 }]).map((s, key) => ({ ...s, key })),
  }));
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const setStep = (key, patch) => set("stepList", form.stepList.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const add = () => {
    const last = form.stepList.at(-1);
    set("stepList", [...form.stepList, { title: "", type: "follow_up", day: (Number(last?.day) || 0) + 2, key: (last?.key ?? 0) + 1 }]);
  };
  const save = async () => {
    if (!form.name.trim()) return setError("Give it a name.");
    if (!form.stepList.some((s) => s.title.trim())) return setError("Describe at least one step.");
    const { category, ...rest } = form;
    const body = { ...rest, ...(withCategory ? { category } : {}), stepList: form.stepList.map(({ title, type, day }) => ({ title, type, day: Number(day) || 0 })) };
    if (await run(() => (item ? api.update(item.id, body) : api.create(body)), item ? "Changes saved" : `${noun} created`)) onClose();
  };
  return (
    <Modal title={item ? `Edit ${noun.toLowerCase()}` : `New ${noun.toLowerCase()}`} onClose={onClose} dismissOnOutside={false}
      description="Each step becomes a task for the deal's owner, due that many days after you start."
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy} onClick={save}>{busy ? "Saving…" : item ? "Save" : "Create"}</PrimaryBtn></>}>
      {error && <p role="alert" className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{error}</p>}
      <div className={withCategory ? "grid grid-cols-[1fr_9rem] gap-3" : ""}>
        <Field label="Name"><TextInput value={form.name} onChange={(e) => set("name", e.target.value)} placeholder={withCategory ? "Enterprise onboarding" : "New lead outreach"} /></Field>
        {withCategory && <Field label="Category"><SelectInput value={form.category} onChange={(e) => set("category", e.target.value)}>{[...new Set([...CATEGORIES, form.category])].map((c) => <option key={c}>{c}</option>)}</SelectInput></Field>}
      </div>
      <Field label="Description"><TextInput value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="When to use it" /></Field>
      <div>
        <div className="grid grid-cols-[1fr_6.5rem_4rem_1.75rem] gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"><span>Step</span><span>Type</span><span>Day</span><span /></div>
        <div className="space-y-2">
          {form.stepList.map((s, i) => (
            <div key={s.key} className="grid grid-cols-[1fr_6.5rem_4rem_1.75rem] gap-2 items-center">
              <input aria-label={`Step ${i + 1}`} value={s.title} onChange={(e) => setStep(s.key, { title: e.target.value })} placeholder="Call to introduce us" className={input} />
              <select aria-label={`Type of step ${i + 1}`} value={s.type} onChange={(e) => setStep(s.key, { type: e.target.value })} className={input}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <input aria-label={`Day of step ${i + 1}`} type="number" min="0" max="365" value={s.day} onChange={(e) => setStep(s.key, { day: e.target.value })} className={input} />
              <button type="button" aria-label={`Remove step ${i + 1}`} disabled={form.stepList.length === 1} onClick={() => set("stepList", form.stepList.filter((x) => x.key !== s.key))} className="text-slate-400 hover:text-red-600 disabled:opacity-30"><X size={15} /></button>
            </div>
          ))}
        </div>
        <button type="button" onClick={add} disabled={form.stepList.length >= 30} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline dark:text-teal-300"><Plus size={13} /> Add a step</button>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} className="h-4 w-4 accent-teal-600" /> Available to use
      </label>
    </Modal>
  );
}

/** Choose the deal. With `optional`, it can also run on its own, with tasks for whoever starts it. */
export function StartDialog({ title, item, optional = false, exclude = [], onStart, onClose }) {
  const { run, busy } = useAction();
  const { data, loading } = useApi(() => crm.deals.list(), []);
  const [dealId, setDealId] = useState("");
  const deals = (data ?? []).filter((d) => !exclude.includes(d.id) && (optional || !isClosed(d.stage)));
  const steps = item.stepList ?? [];
  const start = async () => {
    if (await run(() => onStart(dealId || null), (r) => `${r.tasks} task${r.tasks === 1 ? "" : "s"} created`)) onClose();
  };
  return (
    <Modal title={title} description={item.name} onClose={onClose}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !steps.length || (!optional && !dealId)} onClick={start}>{busy ? "Creating tasks…" : `Create ${steps.length} task${steps.length === 1 ? "" : "s"}`}</PrimaryBtn></>}>
      {!steps.length ? <p className="text-sm text-slate-600 dark:text-slate-300">This one has no steps yet. Edit it and add some first.</p> : (
        <>
          <Field label={optional ? "Deal (optional)" : "Lead or deal"}>
            <SelectInput value={dealId} onChange={(e) => setDealId(e.target.value)}>
              <option value="">{loading && !data ? "Loading…" : optional ? "No deal: assign the tasks to me" : deals.length ? "Choose one" : "No open deals to add"}</option>
              {deals.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.stage}</option>)}
            </SelectInput>
          </Field>
          <ol className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-700">
            {steps.map((s, i) => (
              <li key={i} className="flex justify-between gap-3 px-3 py-2 text-slate-700 dark:text-slate-200"><span>{s.title}</span><span className="shrink-0 text-xs text-slate-400">{s.day === 0 ? "today" : `day ${s.day}`}</span></li>
            ))}
          </ol>
        </>
      )}
    </Modal>
  );
}
