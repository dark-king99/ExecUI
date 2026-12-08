/**
 * ExecAI controls — the organization's policy for what ExecAI may do, the
 * kill switch, and the execution ledger. Administrators only (the server
 * enforces that; this panel is only shown to them).
 *
 * Everything here can only ADD requirements. The platform floor — high-risk
 * work always needs someone else's approval, critical work is never done by
 * ExecAI, nobody approves their own request — isn't a setting, so it isn't shown
 * as one.
 */
import { useState } from "react";
import { useApi } from "../../hooks/useApi";
import { useToast } from "../ui/Toast";
import { execai } from "../../services/api";
import {
  ShieldCheck, ShieldOff, Power, Loader2, RefreshCw, ExternalLink, Ban, CheckCircle2, Clock, AlertCircle,
} from "lucide-react";

const cls = (...a) => a.filter(Boolean).join(" ");
const when = (d) => (d ? new Date(d).toLocaleString() : "—");
const input = "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white";
const card = "rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900";
const RISK = {
  low: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  moderate: "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300",
  high: "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  critical: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
};
const STATUS = {
  completed: ["Done", CheckCircle2, "text-emerald-600"],
  partially_completed: ["Partly done", AlertCircle, "text-amber-600"],
  awaiting_approval: ["Awaiting approval", Clock, "text-violet-600"],
  approved: ["Approved", CheckCircle2, "text-emerald-600"],
  needs_input: ["Needed details", Clock, "text-sky-600"],
  denied: ["Refused", Ban, "text-rose-600"],
  failed: ["Failed", AlertCircle, "text-rose-600"],
  executing: ["Running", Loader2, "text-sky-600"],
  rejected: ["Rejected", Ban, "text-rose-600"],
  changes_requested: ["Sent back", AlertCircle, "text-amber-600"],
  expired: ["Expired", Clock, "text-slate-500"],
  cancelled: ["Cancelled", Ban, "text-slate-500"],
};
const MODULE_LABEL = { crm: "CRM", marketing: "Marketing", network: "Network", services: "Business Services", workspace: "Workspace administration" };

function Toggle({ checked, onChange, label, hint }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" className="mt-1 h-4 w-4 rounded border-slate-300" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

function NumberField({ label, value, min, max, onChange, hint }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</span>
      <input type="number" className={input} min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span className="mt-1 block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

function toggleIn(list, id, on) {
  return on ? [...new Set([...list, id])] : list.filter((x) => x !== id);
}

export default function ExecAIControls() {
  const toast = useToast();
  const { data, loading, error, refetch } = useApi(() => execai.policy(), []);
  const ledger = useApi(() => execai.executions({ limit: 40 }), []);
  const catalog = useApi(() => execai.actions(), []);
  // Unsaved edits only; everything else comes from the server. A background
  // refetch therefore never wipes what someone is in the middle of changing.
  const [edits, setEdits] = useState({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);


  if (loading && !data) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading ExecAI controls…</p>;
  if (error) return <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">{error.message || String(error)}</p>;
  if (!data?.policy) return null;

  const draft = { ...data.policy, ...edits };
  const set = (patch) => setEdits((e) => ({ ...e, ...patch }));
  const suspended = data.policy.writesSuspended;

  async function save() {
    setBusy(true);
    try {
      const { disabledModules, requireApproval, approveModerate, twoPersonActions, approverIds, bulkLimit, allowExternalComms, approvalTtlHours, maxWritesPerRun } = draft;
      await execai.savePolicy({ disabledModules, requireApproval, approveModerate, twoPersonActions, approverIds, bulkLimit, allowExternalComms, approvalTtlHours, maxWritesPerRun });
      toast.success?.("ExecAI policy saved.");
      setEdits({});
      refetch();
      catalog.refetch();
    } catch (e) {
      toast.error?.(e.message);
    } finally { setBusy(false); }
  }

  async function killSwitch() {
    setBusy(true);
    try {
      if (suspended) await execai.resume(); else await execai.suspend(reason || null);
      toast.success?.(suspended ? "ExecAI changes resumed." : "ExecAI changes paused for your organization.");
      setReason("");
      refetch();
      catalog.refetch();
    } catch (e) {
      toast.error?.(e.message);
    } finally { setBusy(false); }
  }

  const highRisk = data.actions.filter((a) => a.risk >= 3);
  const others = data.actions.filter((a) => a.risk < 3);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">ExecAI controls</p>
        <h3 className="mt-1 text-lg font-semibold">What ExecAI may do in your organization</h3>
        <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-500">
          ExecAI always acts with the requesting person's own permissions. These settings add approval steps and limits on top.
          High-risk work (bulk email, closing deals, access changes) always needs someone else's approval, critical work is never done by ExecAI,
          and nobody can approve their own request. Those rules aren't settings.
        </p>
      </div>

      {data.platformWritesDisabled && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          ExecUI has paused ExecAI changes across the platform. Reading still works.
        </p>
      )}

      {/* Kill switch */}
      <section className={cls(card, suspended && "border-rose-300 dark:border-rose-900")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            {suspended ? <ShieldOff size={18} className="mt-0.5 text-rose-600" /> : <ShieldCheck size={18} className="mt-0.5 text-emerald-600" />}
            <div>
              <h4 className="font-semibold">{suspended ? "ExecAI changes are paused" : "ExecAI changes are on"}</h4>
              <p className="mt-1 text-xs text-slate-500">
                {suspended
                  ? `Paused ${when(data.policy.suspendedAt)}${data.policy.suspendedReason ? ` — ${data.policy.suspendedReason}` : ""}. ExecAI can still read and answer; nothing is created or changed.`
                  : "Pausing stops every ExecAI create, update and send at once. People keep using ExecUI normally."}
              </p>
            </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {!suspended && (
              <input className={cls(input, "sm:w-56")} placeholder="Reason (optional)" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            )}
            <button type="button" disabled={busy} onClick={killSwitch}
              className={cls("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50",
                suspended ? "bg-emerald-600 text-white hover:bg-emerald-700" : "bg-rose-600 text-white hover:bg-rose-700")}>
              <Power size={14} /> {suspended ? "Resume ExecAI changes" : "Pause ExecAI changes"}
            </button>
          </div>
        </div>
      </section>

      {/* Policy */}
      <section className={cls(card, "space-y-5")}>
        <h4 className="font-semibold">Approval rules and limits</h4>
        <div className="grid gap-4 md:grid-cols-2">
          <Toggle checked={draft.approveModerate} onChange={(v) => set({ approveModerate: v })}
            label="Approve every moderate-risk change"
            hint="Updating customer records, moving deals, assigning work to colleagues. Off: these run straight away and are audited." />
          <Toggle checked={draft.allowExternalComms} onChange={(v) => set({ allowExternalComms: v })}
            label="Let ExecAI prepare external sends"
            hint="Bulk email still always needs approval. Off: ExecAI refuses to prepare them at all." />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField label="Bulk limit" min={1} max={100} value={draft.bulkLimit} onChange={(v) => set({ bulkLimit: v })} hint="More records than this in one action needs approval." />
          <NumberField label="Changes per request" min={1} max={25} value={draft.maxWritesPerRun} onChange={(v) => set({ maxWritesPerRun: v })} hint="Most changes one ExecAI request may make." />
          <NumberField label="Approval expires after (hours)" min={1} max={336} value={draft.approvalTtlHours} onChange={(v) => set({ approvalTtlHours: v })} />
        </div>

        <div>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">Modules ExecAI may change</p>
          <div className="flex flex-wrap gap-3">
            {data.modules.map((m) => (
              <label key={m} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={!draft.disabledModules.includes(m)} onChange={(e) => set({ disabledModules: toggleIn(draft.disabledModules, m, !e.target.checked) })} />
                {MODULE_LABEL[m] ?? m}
              </label>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Unticked modules stay readable by ExecAI; it just won't change anything in them.</p>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">Also require approval for</p>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-700">
              {others.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={draft.requireApproval.includes(a.id)} onChange={(e) => set({ requireApproval: toggleIn(draft.requireApproval, a.id, e.target.checked) })} />
                  <span className="min-w-0 flex-1 truncate">{a.title} <span className="text-xs text-slate-400">· {MODULE_LABEL[a.module] ?? a.module}</span></span>
                  <span className={cls("rounded-full px-1.5 py-0.5 text-[10px] capitalize", RISK[a.riskLabel])}>{a.riskLabel}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">Need two approvers</p>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-700">
              {[...highRisk, ...others.filter((a) => draft.requireApproval.includes(a.id))].map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={draft.twoPersonActions.includes(a.id)} onChange={(e) => set({ twoPersonActions: toggleIn(draft.twoPersonActions, a.id, e.target.checked) })} />
                  <span className="min-w-0 flex-1 truncate">{a.title} <span className="text-xs text-slate-400">· {MODULE_LABEL[a.module] ?? a.module}</span></span>
                  <span className={cls("rounded-full px-1.5 py-0.5 text-[10px] capitalize", RISK[a.riskLabel])}>{a.riskLabel}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">ExecAI approvers besides administrators</p>
          <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-700">
            {data.members.map((m) => (
              <label key={m.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={draft.approverIds.includes(m.id)} onChange={(e) => set({ approverIds: toggleIn(draft.approverIds, m.id, e.target.checked) })} />
                <span className="truncate">{`${m.firstName} ${m.lastName}`.trim()} <span className="text-xs text-slate-400">{m.email}</span></span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">An approver must also hold the permission for the action they approve, and can never approve their own request.</p>
        </div>

        <div className="flex justify-end">
          <button type="button" disabled={busy} onClick={save}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900">
            {busy && <Loader2 size={14} className="animate-spin" />} Save policy
          </button>
        </div>
      </section>

      {/* Registry */}
      <section className={card}>
        <h4 className="font-semibold">Actions ExecAI supports</h4>
        <p className="mt-1 text-xs text-slate-500">"Depends" means the risk is decided per request, for example by how many records or which role.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-[11px] uppercase text-slate-400">
              <tr><th className="py-1.5 pr-3 font-medium">Action</th><th className="pr-3 font-medium">Module</th><th className="pr-3 font-medium">Risk</th><th className="pr-3 font-medium">Approval</th><th className="font-medium">Required fields</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(catalog.data?.actions ?? []).map((a) => (
                <tr key={a.id}>
                  <td className="py-1.5 pr-3">{a.title}</td>
                  <td className="pr-3 text-xs text-slate-500">{MODULE_LABEL[a.module] ?? a.module}</td>
                  <td className="pr-3"><span className={cls("rounded-full px-1.5 py-0.5 text-[10px] capitalize", RISK[a.riskLabel])}>{a.riskLabel}</span></td>
                  <td className="pr-3 text-xs capitalize">{a.approval}</td>
                  <td className="text-xs text-slate-500">{a.required.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {catalog.data?.prohibited?.length > 0 && (
          <div className="mt-4">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Never done by ExecAI</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-slate-500">
              {catalog.data.prohibited.map((p) => <li key={p.id}>{p.reason}</li>)}
            </ul>
          </div>
        )}
      </section>

      {/* Ledger */}
      <section className={card}>
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-semibold">Execution ledger</h4>
          <button type="button" onClick={() => ledger.refetch()} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs hover:border-sky-300 dark:border-slate-700">
            <RefreshCw size={12} /> Refresh
          </button>
        </div>
        <p className="mt-1 text-xs text-slate-500">Every operation ExecAI was asked to do, including refusals. Entries can't be edited.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="text-[11px] uppercase text-slate-400">
              <tr><th className="py-1.5 pr-3 font-medium">When</th><th className="pr-3 font-medium">Requested by</th><th className="pr-3 font-medium">Action</th><th className="pr-3 font-medium">Risk</th><th className="pr-3 font-medium">Outcome</th><th className="font-medium">Approval</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(ledger.data ?? []).map((r) => {
                const [text, Icon, color] = STATUS[r.status] ?? [r.status, AlertCircle, "text-slate-500"];
                return (
                  <tr key={r.id} className="align-top">
                    <td className="py-1.5 pr-3 text-xs text-slate-500">{when(r.createdAt)}</td>
                    <td className="pr-3 text-xs">{r.userName ?? "—"}</td>
                    <td className="pr-3 text-xs">
                      <span className="font-mono">{r.actionId}</span>
                      {r.origin === "human_approved" && <span className="ml-1 text-[10px] text-violet-600">· after approval{r.approverNames?.length ? ` by ${r.approverNames.join(", ")}` : ""}</span>}
                      {r.failureReason && <span className="block text-[11px] text-slate-500">{r.failureReason}</span>}
                    </td>
                    <td className="pr-3"><span className={cls("rounded-full px-1.5 py-0.5 text-[10px] capitalize", RISK[r.riskLabel] ?? RISK.low)}>{r.riskLabel ?? "—"}</span></td>
                    <td className={cls("pr-3 text-xs", color)}><span className="inline-flex items-center gap-1"><Icon size={12} /> {text}</span></td>
                    <td className="text-xs">
                      {r.approvalId ? <a href={`/approvals?request=${encodeURIComponent(r.approvalId)}`} className="inline-flex items-center gap-1 text-sky-600 hover:underline"><ExternalLink size={11} /> Open</a> : "—"}
                    </td>
                  </tr>
                );
              })}
              {!ledger.loading && !(ledger.data ?? []).length && (
                <tr><td colSpan={6} className="py-4 text-center text-xs text-slate-500">ExecAI hasn't been asked to change anything yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
