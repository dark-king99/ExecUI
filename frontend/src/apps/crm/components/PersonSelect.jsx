/** Pick someone from the workspace, for an owner or an assignee. */
import { useApi } from "../../../hooks/useApi";
import { account } from "../../../services/api";
import { Field, SelectInput } from "./crm-ui";

export default function PersonSelect({ label = "Owner", value, onChange, emptyLabel = "Me" }) {
  const { data } = useApi(() => account.team.list(), [], { cacheKey: "account:team" });
  const people = (data ?? []).filter((p) => p.status === "active" || p.id === value);
  return (
    <Field label={label}>
      <SelectInput value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)}>
        {!value && <option value="">{emptyLabel}</option>}
        {people.map((p) => <option key={p.id} value={p.id}>{p.name || p.email}</option>)}
      </SelectInput>
    </Field>
  );
}
