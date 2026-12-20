/**
 * Create or edit a lead or a deal. They are one record: a lead is a deal in its
 * first stages, so both use this form with their own list of stages.
 */
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { crm } from "../../../services/api";
import useAction from "../../../hooks/useAction";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import { Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn } from "./crm-ui";
import ContactSelect from "./ContactSelect";
import PersonSelect from "./PersonSelect";
import { DEAL_STAGES, OPEN_STAGES, LEAD_STAGES, LOSS_REASONS, SOURCES, isClosed } from "./deals";

/** Why a deal was lost: the usual reasons, or your own words. */
function LossReason({ value, onChange }) {
  const [own, setOwn] = useState(!!value && !LOSS_REASONS.includes(value));
  return (
    <>
      <Field label="Why was it lost?">
        <SelectInput value={own ? "other" : value ?? ""} onChange={(e) => { const o = e.target.value === "other"; setOwn(o); onChange(o ? "" : e.target.value); }}>
          <option value="">Not recorded</option>
          {LOSS_REASONS.map((r) => <option key={r}>{r}</option>)}
          <option value="other">Something else</option>
        </SelectInput>
      </Field>
      {own && <Field label="Reason"><TextInput value={value ?? ""} maxLength={300} onChange={(e) => onChange(e.target.value)} placeholder="What happened?" /></Field>}
    </>
  );
}

const start = (deal, lead) => ({
  name: deal?.name ?? "", value: deal?.rawValue ?? "", probability: deal?.probability ?? "",
  stage: deal?.stage ?? (lead ? "New" : "Discovery"), source: deal?.source ?? "Inbound",
  ownerId: deal?.ownerId ?? undefined, contactId: deal?.contactId ?? null,
  expectedCloseDate: deal?.expectedCloseDate ?? "", closeReason: deal?.closeReason ?? "", renewalDate: deal?.renewalDate ?? "",
});

export default function DealDialog({ deal = null, lead = false, onClose, onDeleted }) {
  const { run, busy } = useAction();
  const [form, setForm] = useState(() => start(deal, lead));
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const noun = lead ? "lead" : "deal";
  const stages = lead ? (deal ? [...LEAD_STAGES, "Closed Lost"] : LEAD_STAGES) : deal ? DEAL_STAGES : OPEN_STAGES;

  const save = async () => {
    if (!form.name.trim()) return setError("Give it a name.");
    const body = {
      name: form.name.trim(), stage: form.stage, value: Number(form.value) || 0, contactId: form.contactId,
      source: form.source, expectedCloseDate: form.expectedCloseDate || null,
      ...(form.ownerId ? { ownerId: form.ownerId } : {}),
      ...(form.probability !== "" && !isClosed(form.stage) ? { probability: Number(form.probability) } : {}),
      ...(form.stage === "Closed Lost" ? { closeReason: form.closeReason } : {}),
      ...(form.stage === "Closed Won" ? { renewalDate: form.renewalDate || null } : {}),
    };
    const api = lead ? crm.leads : crm.deals;
    const saved = await run(() => (deal ? api.update(deal.id, body) : api.create(body)), deal ? "Changes saved" : `${lead ? "Lead" : "Deal"} created`);
    if (saved) onClose();
  };

  if (confirming) {
    return (
      <ConfirmDialog title={`Delete this ${noun}?`} confirmLabel={`Delete ${noun}`} onClose={() => setConfirming(false)}
        onConfirm={async () => { if (await run(() => crm.deals.delete(deal.id), `${lead ? "Lead" : "Deal"} deleted`)) { onDeleted?.(); onClose(); } }}>
        <p><strong>{deal.name}</strong> will be removed from the pipeline, forecast and reports. Its tasks are kept.</p>
        {!lead && <p>If the customer said no, move it to Closed Lost instead so it still counts in your win rate.</p>}
      </ConfirmDialog>
    );
  }

  return (
    <Modal title={deal ? `Edit ${noun}` : `New ${noun}`} onClose={onClose} dismissOnOutside={false}
      footer={
        <>
          {deal && <button type="button" onClick={() => setConfirming(true)} className="mr-auto inline-flex items-center gap-1.5 text-sm text-red-600 hover:underline dark:text-red-400"><Trash2 size={14} /> Delete</button>}
          <GhostBtn onClick={onClose}>Cancel</GhostBtn>
          <PrimaryBtn color="teal" disabled={busy} onClick={save}>{busy ? "Saving…" : deal ? "Save" : "Create"}</PrimaryBtn>
        </>
      }>
      {error && <p role="alert" className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{error}</p>}
      <Field label="Name"><TextInput value={form.name} onChange={(e) => set("name", e.target.value)} placeholder={lead ? "Acme Corp, annual plan" : "Acme Corp, enterprise license"} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Stage"><SelectInput value={form.stage} onChange={(e) => set("stage", e.target.value)}>{stages.map((s) => <option key={s}>{s}</option>)}</SelectInput></Field>
        <Field label="Value ($)"><TextInput type="number" min="0" value={form.value} onChange={(e) => set("value", e.target.value)} placeholder="0" /></Field>
        {!isClosed(form.stage) && <Field label="Expected to close"><TextInput type="date" value={form.expectedCloseDate} onChange={(e) => set("expectedCloseDate", e.target.value)} /></Field>}
        {!isClosed(form.stage) && <Field label="Chance of winning (%)"><TextInput type="number" min="0" max="100" value={form.probability} onChange={(e) => set("probability", e.target.value)} placeholder="10" /></Field>}
        {form.stage === "Closed Lost" && <LossReason value={form.closeReason} onChange={(v) => set("closeReason", v)} />}
        {form.stage === "Closed Won" && <Field label="Renews on (optional)"><TextInput type="date" value={form.renewalDate} onChange={(e) => set("renewalDate", e.target.value)} /></Field>}
        <PersonSelect value={form.ownerId} onChange={(v) => set("ownerId", v)} />
        <Field label="Source"><SelectInput value={form.source} onChange={(e) => set("source", e.target.value)}>{[...new Set([...SOURCES, form.source])].map((s) => <option key={s}>{s}</option>)}</SelectInput></Field>
      </div>
      <ContactSelect value={form.contactId} onChange={(v) => set("contactId", v)} />
    </Modal>
  );
}

/** Asked when a deal is dragged to Won or Lost: the one thing worth recording. */
export function CloseDealDialog({ deal, stage, onClose, onSave }) {
  const [reason, setReason] = useState("");
  const [renewal, setRenewal] = useState("");
  const [busy, setBusy] = useState(false);
  const won = stage === "Closed Won";
  const save = async () => {
    setBusy(true);
    await onSave(won ? { stage, renewalDate: renewal || null } : { stage, closeReason: reason });
    setBusy(false);
  };
  return (
    <Modal title={won ? "Mark as won" : "Mark as lost"} description={`${deal.name} · ${deal.value}`} onClose={onClose}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn color="teal" disabled={busy} onClick={save}>{busy ? "Saving…" : won ? "Mark as won" : "Mark as lost"}</PrimaryBtn></>}>
      {won ? (
        <>
          <Field label="Renews on (optional)"><TextInput type="date" value={renewal} onChange={(e) => setRenewal(e.target.value)} /></Field>
          <p className="text-xs text-slate-500">Leave it empty and Renewals will show one year from today, marked as estimated.</p>
        </>
      ) : <LossReason value={reason} onChange={setReason} />}
    </Modal>
  );
}
