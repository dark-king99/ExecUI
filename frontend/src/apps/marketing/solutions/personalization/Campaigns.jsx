import { useState } from "react";
import { Plus, Pencil, Trash2, Copy, Code2 } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import { useToast } from "../../../../components/ui/Toast";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import useRecordFocus from "../../../../hooks/useRecordFocus";
import { marketing } from "../../../../services/api";
import { SolutionShell, Section, Loading, Modal, Field, TextInput, TextArea, SelectInput, PrimaryBtn, GhostBtn, RowBtn, Table, Empty, ErrorNote, rowCls, cell, fmtNum } from "../../components/mkt-ui";
import { toLocalInput } from "../social/platformMeta";

const STATE = { active: ["Showing", "success"], scheduled: ["Scheduled", "info"], paused: ["Paused", "warning"], ended: ["Ended", "neutral"], draft: ["Draft", "neutral"] };
const BLANK = { name: "", placement: "banner", pagePath: "*", headline: "", body: "", buttonText: "", buttonUrl: "", startsAt: "", endsAt: "", versionB: null };

function Preview({ placement, headline, body, button }) {
  const popup = placement === "popup";
  return (
    <div className={`rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60 ${popup ? "flex justify-end" : ""}`} aria-label="Preview">
      <div className={popup ? "w-56 rounded-lg bg-white p-3 text-slate-900 shadow" : "flex flex-wrap items-center justify-center gap-2 rounded bg-slate-900 px-3 py-2 text-center text-white"}>
        <p className="text-sm font-semibold">{headline || "Headline"}</p>
        {body && <p className="text-xs opacity-80">{body}</p>}
        {button && <span className={`inline-block rounded px-2 py-1 text-xs font-medium ${popup ? "mt-2 bg-slate-900 text-white" : "bg-white text-slate-900"}`}>{button}</span>}
      </div>
    </div>
  );
}

function Wording({ value, onChange, placement }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <Field label="Headline"><TextInput maxLength={120} value={value.headline ?? ""} onChange={set("headline")} placeholder="Free delivery this week" /></Field>
      <Field label="Text (optional)"><TextArea rows={2} maxLength={300} value={value.body ?? ""} onChange={set("body")} /></Field>
      <Field label="Button text"><TextInput maxLength={40} value={value.buttonText ?? ""} onChange={set("buttonText")} placeholder="Shop now" /></Field>
      <Preview placement={placement} headline={value.headline} body={value.body} button={value.buttonText} />
    </div>
  );
}

function Editor({ campaign, onClose }) {
  const { run, busy } = useAction();
  const [f, setF] = useState(() => (campaign ? { ...BLANK, ...campaign, startsAt: toLocalInput(campaign.startsAt), endsAt: toLocalInput(campaign.endsAt) } : BLANK));
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  const save = async () => {
    const data = { name: f.name, placement: f.placement, pagePath: f.pagePath, headline: f.headline, body: f.body, buttonText: f.buttonText, buttonUrl: f.buttonUrl, versionB: f.versionB, startsAt: iso(f.startsAt), endsAt: iso(f.endsAt) };
    if (await run(() => (campaign ? marketing.web.update(campaign.id, data) : marketing.web.create(data)), campaign ? "Saved" : "Created. Start it when you're ready.")) onClose();
  };
  return (
    <Modal title={campaign ? `Edit ${campaign.name}` : "New web campaign"} onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !f.name.trim() || !f.headline.trim()} onClick={save}>{busy ? "Saving…" : "Save"}</PrimaryBtn></>}>
      {campaign?.views > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Changing the wording starts the counts again, so results always match what people saw.</p>}
      <Field label="Name"><TextInput value={f.name} onChange={set("name")} placeholder="Delivery offer" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Show as"><SelectInput value={f.placement} onChange={set("placement")}><option value="banner">Banner at the top</option><option value="popup">Popup in the corner</option></SelectInput></Field>
        <Field label="Pages"><TextInput value={f.pagePath} onChange={set("pagePath")} /></Field>
      </div>
      <p className="text-xs text-slate-500">* is every page, /pricing is one page, /blog/* is everything under it.</p>
      <Wording value={f} onChange={setF} placement={f.placement} />
      <Field label="Button link"><TextInput value={f.buttonUrl ?? ""} onChange={set("buttonUrl")} placeholder="https:// or /pricing" /></Field>
      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
        <input type="checkbox" className="accent-indigo-600" checked={!!f.versionB} onChange={(e) => setF((p) => ({ ...p, versionB: e.target.checked ? { headline: p.headline, body: p.body, buttonText: p.buttonText } : null }))} />
        Compare with a second version
      </label>
      {f.versionB && (
        <fieldset className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <legend className="px-1 text-xs font-medium text-slate-500">Version B, shown to half of visitors</legend>
          <Wording value={f.versionB} onChange={(versionB) => setF((p) => ({ ...p, versionB }))} placement={f.placement} />
        </fieldset>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start (optional)"><TextInput type="datetime-local" value={f.startsAt} onChange={set("startsAt")} /></Field>
        <Field label="End (optional)"><TextInput type="datetime-local" value={f.endsAt} onChange={set("endsAt")} /></Field>
      </div>
    </Modal>
  );
}

function Snippet() {
  const toast = useToast();
  const { data, error } = useApi(() => marketing.web.snippet(), []);
  const copy = () => navigator.clipboard.writeText(data.tag).then(() => toast({ message: "Script copied", type: "success" }), () => toast({ message: "Your browser didn't allow copying. Select it and copy.", type: "error" }));
  return (
    <Section title="Add this to your website" icon={Code2} actions={data && <GhostBtn onClick={copy}><Copy size={14} /> Copy</GhostBtn>}>
      <ErrorNote error={error} />
      {data && (
        <div className="space-y-2">
          <code className="block select-all break-all rounded-lg bg-slate-50 p-3 text-xs text-slate-800 dark:bg-slate-800/60 dark:text-slate-100">{data.tag}</code>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Paste it once, before &lt;/body&gt; on every page. It sets no cookies and records only views and clicks.{" "}
            {data.lastSeenAt ? `Last loaded ${new Date(data.lastSeenAt).toLocaleString()}${data.lastHost ? ` on ${data.lastHost}` : ""}.` : "It hasn't been loaded yet."}
          </p>
        </div>
      )}
    </Section>
  );
}

const result = (c) => {
  if (!c.versionB) return "One version";
  if (!c.decided) return "No clear winner yet";
  return `Version ${c.lift == null || c.lift > 0 ? "B" : "A"} wins (A ${c.a.rate ?? 0}%, B ${c.b.rate ?? 0}%)`;
};

export default function Campaigns() {
  const focus = useRecordFocus();
  const { run, busy } = useAction();
  const { data, loading, error } = useApi(() => marketing.web.list(), [], { pollingInterval: 60000 });
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const all = data ?? [];
  return (
    <SolutionShell solutionId="personalization" title="Web Campaigns" subtitle="What visitors see on your website"
      actions={<PrimaryBtn onClick={() => setEditing({})}><Plus size={15} /> New campaign</PrimaryBtn>}>
      {editing && <Editor campaign={editing.id ? editing : null} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmDialog title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)} onConfirm={async () => { await run(() => marketing.web.delete(removing.id), "Campaign deleted"); setRemoving(null); }}>
          <p>It stops showing on your site, and its results are deleted.</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      <Section pad={false}>
        {loading && !data ? <Loading table /> : all.length === 0 ? <Empty>No campaigns yet.</Empty> : (
          <Table columns={["Campaign", "Pages", "Seen", "Clicked", "Comparison", "Status", ""]}>
            {all.map((c) => {
              const [label, variant] = STATE[c.state] ?? STATE.draft;
              return (
                <tr key={c.id} data-record-id={c.id} className={focus.className(c.id, rowCls)}>
                  <td className={cell}><span className="font-medium text-slate-900 dark:text-white">{c.name}</span><span className="block text-xs text-slate-500">{c.placement === "popup" ? "Popup" : "Banner"}: {c.headline}</span></td>
                  <td className={cell}>{c.pagePath === "*" ? "Every page" : c.pagePath}</td>
                  <td className={cell}>{fmtNum(c.views)}</td>
                  <td className={cell}>{c.rate != null ? `${c.rate}%` : "—"}</td>
                  <td className={cell}>{result(c)}</td>
                  <td className={cell}><StatusBadge label={label} variant={variant} /></td>
                  <td className={cell}>
                    <div className="flex items-center justify-end gap-1">
                      {c.state !== "ended" && <GhostBtn disabled={busy} onClick={() => run(() => (c.status === "active" ? marketing.web.pause(c.id) : marketing.web.start(c.id)), c.status === "active" ? "Paused" : "Started")}>{c.status === "active" ? "Pause" : "Start"}</GhostBtn>}
                      <RowBtn icon={Pencil} label={`Edit ${c.name}`} onClick={() => setEditing(c)} />
                      <RowBtn icon={Trash2} danger label={`Delete ${c.name}`} onClick={() => setRemoving(c)} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Section>
      <Snippet />
    </SolutionShell>
  );
}
