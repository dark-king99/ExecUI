import { useState } from "react";
import { Link } from "react-router-dom";
import { DollarSign, Megaphone, TrendingUp, Wallet, Plus, Pencil, Trash2 } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import useRecordFocus from "../../../../hooks/useRecordFocus";
import { marketing } from "../../../../services/api";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, Modal, Field, TextInput, SelectInput, PrimaryBtn, GhostBtn, RowBtn, Table, Empty, Filters, rowCls, cell, fmtMoney, fmtNum } from "../../components/mkt-ui";

// Email is missing on purpose: those campaigns are made and sent in Email Studio.
const CHANNELS = { paid_search: "Search ads", paid_social: "Social ads", social: "Social posts", display: "Display ads", event: "Events", print: "Print and outdoor", sms: "SMS", partner: "Partners", other: "Other" };
const STATUS = { draft: ["Draft", "neutral"], scheduled: ["Scheduled", "indigo"], active: ["Active", "success"], running: ["Sending", "success"], paused: ["Paused", "warning"], completed: ["Finished", "info"], canceled: ["Canceled", "neutral"], failed: ["Failed", "danger"] };
const AMOUNTS = [["budget", "Budget"], ["spent", "Spent so far"]];
const RESULTS = [["revenue", "Revenue"], ["leads", "Leads"], ["clicks", "Clicks"], ["conversions", "Sales"]];
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");

function Editor({ campaign, onClose }) {
  const { run, busy } = useAction();
  const email = campaign?.tracked;
  const [f, setF] = useState(() => ({
    name: campaign?.name ?? "", channel: campaign?.channel ?? "paid_social", status: campaign?.status ?? "active",
    startDate: day(campaign?.startDate), endDate: day(campaign?.endDate),
    ...Object.fromEntries([...AMOUNTS, ...RESULTS].map(([k]) => [k, campaign?.[k] || ""])),
  }));
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const number = ([k, label]) => <Field key={k} label={label}><TextInput type="number" min={0} step={["leads", "clicks", "conversions"].includes(k) ? 1 : "any"} value={f[k]} onChange={set(k)} placeholder="0" /></Field>;
  const save = async () => {
    const data = email ? { budget: f.budget, spent: f.spent } : f;
    if (await run(() => (campaign ? marketing.campaigns.update(campaign.id, data) : marketing.campaigns.create(data)), campaign ? "Saved" : "Campaign added")) onClose();
  };
  return (
    <Modal title={campaign ? campaign.name : "Add a campaign"} onClose={onClose} dismissOnOutside={false}
      description={email ? "Clicks, sales and revenue are tracked for email. Only the cost needs entering." : "For ads, events and anything else run outside ExecUI."}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !f.name.trim()} onClick={save}>{busy ? "Saving…" : "Save"}</PrimaryBtn></>}>
      {!email && (
        <>
          <Field label="Name"><TextInput value={f.name} onChange={set("name")} placeholder="Rainy season ads" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Channel"><SelectInput value={f.channel} onChange={set("channel")}>{Object.entries(CHANNELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectInput></Field>
            <Field label="Status"><SelectInput value={f.status} onChange={set("status")}>{["draft", "active", "paused", "completed"].map((k) => <option key={k} value={k}>{STATUS[k][0]}</option>)}</SelectInput></Field>
            <Field label="Start"><TextInput type="date" value={f.startDate} onChange={set("startDate")} /></Field>
            <Field label="End"><TextInput type="date" value={f.endDate} onChange={set("endDate")} /></Field>
          </div>
        </>
      )}
      <div className="grid grid-cols-2 gap-3">{AMOUNTS.map(number)}{!email && RESULTS.map(number)}</div>
    </Modal>
  );
}

export default function Reports() {
  const focus = useRecordFocus("open");
  const { run } = useAction();
  const { data, loading, error } = useApi(() => marketing.campaigns.list(), [], { pollingInterval: 120000 });
  const [channel, setChannel] = useState("all");
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const all = data ?? [];
  const names = [...new Set(all.map((c) => c.channelName))];
  const shown = channel === "all" ? all : all.filter((c) => c.channelName === channel);
  const revenue = all.reduce((s, c) => s + c.revenue, 0);
  const spend = all.reduce((s, c) => s + c.spent, 0);

  return (
    <SolutionShell solutionId="intelligence" title="Campaigns" subtitle="What each campaign cost and what it brought in"
      actions={<PrimaryBtn onClick={() => setEditing({})}><Plus size={15} /> Add campaign</PrimaryBtn>}>
      {editing && <Editor campaign={editing.id ? editing : null} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmDialog title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)} onConfirm={async () => { await run(() => marketing.campaigns.delete(removing.id), "Campaign deleted"); setRemoving(null); }}>
          <p>Its cost and results leave every marketing report.</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      <MetricGrid cols={4} loading={loading && !data} items={[
        { label: "Campaigns", value: fmtNum(all.length), icon: Megaphone },
        { label: "Revenue", value: fmtMoney(revenue), icon: DollarSign },
        { label: "Spent", value: fmtMoney(spend), icon: Wallet },
        { label: "Return on spend", value: spend ? `${(revenue / spend).toFixed(1)}×` : "—", icon: TrendingUp },
      ]} />
      {names.length > 1 && <Filters value={channel} onChange={setChannel} items={[{ id: "all", label: "All", count: all.length }, ...names.map((n) => ({ id: n, label: n, count: all.filter((c) => c.channelName === n).length }))]} />}
      <Section pad={false}>
        {loading && !data ? <Loading table /> : shown.length === 0 ? <Empty>No campaigns yet. Send one from <Link to="/marketing/engagement/email" className="font-medium text-indigo-600 dark:text-indigo-400">Email Studio</Link>, or add one you run elsewhere.</Empty> : (
          <Table columns={["Campaign", "Status", "Spent", "Clicks", "Leads", "Sales", "Revenue", "Return", ""]}>
            {shown.map((c) => {
              const [label, variant] = STATUS[c.status] ?? [c.status, "neutral"];
              return (
                <tr key={c.id} data-record-id={c.id} className={focus.className(c.id, rowCls)}>
                  <td className={cell}><span className="font-medium text-slate-900 dark:text-white">{c.name}</span><span className="block text-xs text-slate-500">{c.channelName}</span></td>
                  <td className={cell}><StatusBadge label={label} variant={variant} /></td>
                  <td className={cell}>{fmtMoney(c.spent)}</td>
                  <td className={cell}>{fmtNum(c.clicks)}</td>
                  <td className={cell}>{c.tracked ? "—" : fmtNum(c.leads)}</td>
                  <td className={cell}>{fmtNum(c.conversions)}</td>
                  <td className={cell}>{fmtMoney(c.revenue)}</td>
                  <td className={cell}>{c.roi != null ? `${c.roi}%` : "—"}</td>
                  <td className={cell}>
                    <div className="flex justify-end gap-1">
                      <RowBtn icon={Pencil} label={c.tracked ? `Record the cost of ${c.name}` : `Edit ${c.name}`} onClick={() => setEditing(c)} />
                      {!c.tracked && <RowBtn icon={Trash2} danger label={`Delete ${c.name}`} onClick={() => setRemoving(c)} />}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Section>
      <p className="text-xs text-slate-500 dark:text-slate-400">Email revenue is the won deals whose contact clicked that email last, within 90 days of buying. For other channels it is the figure you enter.</p>
    </SolutionShell>
  );
}
