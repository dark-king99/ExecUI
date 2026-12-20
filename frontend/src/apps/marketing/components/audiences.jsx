/**
 * Who is in an audience: rules that keep it up to date, or people picked by hand.
 * Used by Segments and Email Studio, so both edit audiences the same way.
 */
import { useState } from "react";
import { X, Plus } from "lucide-react";
import { useApi } from "../../../hooks/useApi";
import useAction from "../../../hooks/useAction";
import { marketing } from "../../../services/api";
import RuleBuilder, { blankTree, normalizeTree } from "./RuleBuilder";
import { Modal, PrimaryBtn, GhostBtn, TextInput, Loading, RowBtn, ErrorNote, fmtNum } from "./mkt-ui";

export const AUDIENCE_STATE = {
  ready: ["Ready", "emerald"], empty: ["No one yet", "slate"], "needs rules": ["Needs rules", "amber"], broken: ["Rules don't work", "rose"],
};

export function RulesDialog({ audience, onClose }) {
  const { run, busy } = useAction();
  const [tree, setTree] = useState(audience.definition?.rules?.length ? audience.definition : blankTree());
  const { data: preview } = useApi(() => (audience.definition ? marketing.audiences.preview(audience.id) : Promise.resolve(null)), [audience.id, audience.updatedAt]);
  const save = async () => {
    const saved = await run(() => marketing.audiences.setDefinition(audience.id, { kind: "dynamic", definition: normalizeTree(tree) }));
    if (!saved) return;
    await run(() => marketing.audiences.preview(audience.id), (p) => `Saved. ${fmtNum(p.members)} people match.`);
    onClose();
  };
  return (
    <Modal title={`Rules for ${audience.name}`} description="People join and leave by themselves as they match." onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !tree.rules.length} onClick={save}>{busy ? "Saving…" : "Save rules"}</PrimaryBtn></>}>
      <RuleBuilder tree={tree} onChange={setTree} />
      {preview && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Now: {fmtNum(preview.members)} people, {fmtNum(preview.sendable)} can receive email.
          {preview.sample?.length > 0 && ` For example ${preview.sample.slice(0, 3).map((s) => s.name || s.email).join(", ")}.`}
        </p>
      )}
    </Modal>
  );
}

export function MembersDialog({ audience, onClose }) {
  const { run, busy } = useAction();
  const [q, setQ] = useState("");
  const { data: members, error } = useApi(() => marketing.audiences.members(audience.id), [audience.id]);
  const { data: found } = useApi(() => marketing.journeys.contacts(q), [q]);
  const inside = new Set((members ?? []).map((m) => m.id));
  const choices = (found ?? []).filter((c) => !inside.has(c.id)).slice(0, 8);
  return (
    <Modal title={`People in ${audience.name}`} description="Picked by hand from your CRM contacts." onClose={onClose} footer={<GhostBtn onClick={onClose}>Done</GhostBtn>}>
      <ErrorNote error={error} />
      <TextInput aria-label="Find a contact" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a contact by name or email" />
      <ul className="max-h-44 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
        {choices.map((c) => (
          <li key={c.id} className="flex items-center gap-2 py-1.5 text-sm">
            <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">{c.name} <span className="text-slate-400">{c.email}</span></span>
            <RowBtn icon={Plus} label={`Add ${c.name}`} disabled={busy} onClick={() => run(() => marketing.audiences.addMembers(audience.id, [c.id]))} />
          </li>
        ))}
        {found && !choices.length && <li className="py-2 text-sm text-slate-500">{q ? "No other contact matches." : "Everyone is already in."}</li>}
      </ul>
      <h4 className="text-xs font-semibold text-slate-500">In this audience ({fmtNum(members?.length ?? 0)})</h4>
      {!members ? !error && <Loading rows={1} /> : members.length === 0 ? <p className="text-sm text-slate-500">No one yet.</p> : (
        <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">{m.name} <span className="text-slate-400">{m.email}</span></span>
              <RowBtn icon={X} danger label={`Remove ${m.name}`} disabled={busy} onClick={() => run(() => marketing.audiences.removeMember(audience.id, m.id))} />
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
