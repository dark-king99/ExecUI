/**
 * Pick the CRM contact a lead or deal is with. Optional: a deal only appears
 * under an account when it is linked here.
 */
import { useApi } from "../../../hooks/useApi";
import { crm } from "../../../services/api";
import { Field, SelectInput } from "./crm-ui";

export default function ContactSelect({ value, onChange, label = "Contact (optional)" }) {
  const { data } = useApi(() => crm.customers.list(), []);
  const contacts = Array.isArray(data) ? data : data?.data ?? [];
  return (
    <Field label={label}>
      <SelectInput value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">No contact</option>
        {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.email ? ` — ${c.email}` : ""}</option>)}
      </SelectInput>
    </Field>
  );
}
