/** Create or edit a contact. A partner is a contact with a partner type. */
import { useState } from "react";
import { crm } from "../../../services/api";
import useAction from "../../../hooks/useAction";
import { Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn } from "./crm-ui";

const TYPES = ["Reseller", "Referral", "Technology", "Implementation"];
const TIERS = ["Gold", "Silver", "Bronze"];

export default function ContactDialog({ contact = null, partner = false, onClose }) {
  const { run, busy } = useAction();
  const [error, setError] = useState(null);
  const [form, setForm] = useState(() => ({
    name: contact?.name ?? "", email: contact?.email ?? "", phone: contact?.phone ?? "",
    company: contact?.company ?? "", jobTitle: contact?.jobTitle ?? "",
    partnerType: contact?.partnerType ?? (partner ? "Reseller" : ""), partnerTier: contact?.partnerTier ?? "",
  }));
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const noun = partner ? "partner" : "contact";
  const save = async () => {
    if (!form.name.trim()) return setError("A name is required.");
    const ok = await run(() => (contact ? crm.customers.update(contact.id, form) : crm.customers.create(form)), contact ? "Changes saved" : `${partner ? "Partner" : "Contact"} added`);
    if (ok) onClose();
  };
  return (
    <Modal title={contact ? `Edit ${noun}` : `New ${noun}`} onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy} onClick={save}>{busy ? "Saving…" : contact ? "Save" : "Add"}</PrimaryBtn></>}>
      {error && <p role="alert" className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{error}</p>}
      <Field label="Name"><TextInput value={form.name} onChange={set("name")} placeholder="Jane Doe" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Company"><TextInput value={form.company} onChange={set("company")} placeholder="Acme Corp" /></Field>
        <Field label="Job title"><TextInput value={form.jobTitle} onChange={set("jobTitle")} placeholder="Head of Operations" /></Field>
        <Field label="Email"><TextInput type="email" value={form.email} onChange={set("email")} placeholder="jane@acme.com" /></Field>
        <Field label="Phone"><TextInput type="tel" value={form.phone} onChange={set("phone")} placeholder="+1 555 0100" /></Field>
        <Field label="Partner type">
          <SelectInput value={form.partnerType} onChange={set("partnerType")}>
            <option value="">Not a partner</option>
            {TYPES.map((t) => <option key={t}>{t}</option>)}
          </SelectInput>
        </Field>
        {form.partnerType && (
          <Field label="Partner tier">
            <SelectInput value={form.partnerTier} onChange={set("partnerTier")}>
              <option value="">No tier</option>
              {TIERS.map((t) => <option key={t}>{t}</option>)}
            </SelectInput>
          </Field>
        )}
      </div>
    </Modal>
  );
}
