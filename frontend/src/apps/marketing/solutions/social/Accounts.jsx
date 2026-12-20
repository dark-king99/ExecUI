import { useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { marketing } from "../../../../services/api";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import { SolutionShell, Section, Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn, Loading, ErrorNote, RowBtn, Empty, fmtNum } from "../../components/mkt-ui";
import { platformMeta } from "./platformMeta";

function AccountDialog({ account, platforms, onClose }) {
  const { run, busy } = useAction();
  const [form, setForm] = useState({ platform: account?.platform ?? platforms[0].id, handle: account?.handle ?? "", displayName: account?.displayName ?? "", followers: account?.followers ?? "" });
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => {
    const ok = await run(() => (account ? marketing.social.updateAccount(account.id, { displayName: form.displayName, followers: form.followers }) : marketing.social.addAccount(form)), account ? "Saved" : "Account added");
    if (ok) onClose();
  };
  return (
    <Modal title={account ? `Update @${account.handle}` : "Add an account"} onClose={onClose}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !form.handle.trim()} onClick={save}>{busy ? "Saving…" : account ? "Save" : "Add"}</PrimaryBtn></>}>
      {!account && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Platform"><SelectInput value={form.platform} onChange={set("platform")}>{platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectInput></Field>
          <Field label="Page or handle"><TextInput value={form.handle} onChange={set("handle")} placeholder="mybusiness" /></Field>
        </div>
      )}
      <Field label="Name"><TextInput value={form.displayName} onChange={set("displayName")} placeholder="My Business" /></Field>
      <Field label="Followers today"><TextInput type="number" min={0} value={form.followers} onChange={set("followers")} placeholder="0" /></Field>
      <p className="text-xs text-slate-500 dark:text-slate-400">Each update is kept by day, and the Growth page draws the trend from them.</p>
    </Modal>
  );
}

export default function Accounts() {
  const { run } = useAction();
  const { data: platforms } = useApi(() => marketing.social.platforms(), []);
  const { data: accounts, loading, error } = useApi(() => marketing.social.accounts(), []);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  return (
    <SolutionShell solutionId="social" title="Accounts" subtitle="Your pages and how many people follow them"
      actions={<PrimaryBtn disabled={!platforms} onClick={() => setEditing({})}><Plus size={14} /> Add account</PrimaryBtn>}>
      {editing && <AccountDialog account={editing.id ? editing : null} platforms={platforms.platforms} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmDialog title={`Remove @${removing.handle}?`} confirmLabel="Remove" onClose={() => setRemoving(null)}
          onConfirm={async () => { await run(() => marketing.social.removeAccount(removing.id), "Account removed"); setRemoving(null); }}>
          <p>It no longer counts towards your followers. Nothing changes on {removing.platformName}.</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      {loading && !accounts ? <Loading rows={3} /> : (
        <Section pad={false}>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(accounts ?? []).length === 0 && <Empty>No accounts yet. Add the pages you post from.</Empty>}
            {(accounts ?? []).map((a) => {
              const m = platformMeta(a.platform);
              return (
                <div key={a.id} className="flex items-center gap-3 px-5 py-3.5">
                  <m.Icon size={18} className={m.color} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-white">{a.displayName}</p>
                    <p className="truncate text-xs text-slate-500">{m.name} · @{a.handle}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{fmtNum(a.followers)}</p>
                    <p className="text-xs text-slate-500">as of {new Date(a.followersAt).toLocaleDateString()}</p>
                  </div>
                  <RowBtn icon={Pencil} label={`Update @${a.handle}`} onClick={() => setEditing(a)} />
                  <RowBtn icon={Trash2} danger label={`Remove @${a.handle}`} onClick={() => setRemoving(a)} />
                </div>
              );
            })}
          </div>
        </Section>
      )}
    </SolutionShell>
  );
}
