import { useState, useMemo } from "react";
import { Users, Plus, Search, IdCard, Ban, CheckCircle2, Trash2, Mail, Copy, Check, KeyRound, ShieldOff } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import { Card, Stat } from "../../components/ui/Card";
import StatusBadge from "../../components/ui/StatusBadge";
import { SkeletonCard, SkeletonTable } from "../../components/ui/Skeleton";
import { useToast } from "../../components/ui/Toast";
import { useApi, useMutation } from "../../hooks/useApi";
import { enterprise } from "../../services/api";
import Modal from "../../components/ui/Modal";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import useAction from "../../hooks/useAction";
import { useUser } from "../../context/UserContext";

function AddMemberModal({ roles, onClose, onCreated }) {
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", employeeId: "", role: "employee" });
  const [err, setErr] = useState(null);
  const [done, setDone] = useState(null);
  const [copied, setCopied] = useState(false);
  const { mutate, loading } = useMutation((d) => enterprise.users.invite(d), {
    onSuccess: (u) => { setDone(u); onCreated(); },
    onError: (e) => setErr(e?.message ?? "Failed"),
  });
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  if (done) {
    return (
      <Modal title="Employee provisioned" onClose={onClose}
        footer={<button onClick={onClose} className="text-sm px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition">Done</button>}>
        <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 text-sm"><CheckCircle2 size={16} /> {done.fullName} can now complete signup.</div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
          <div className="flex items-center justify-between px-4 py-2.5">
            <div><div className="text-[11px] uppercase tracking-wide text-slate-400">Employee ID</div><div className="font-mono font-semibold text-slate-900 dark:text-white">{done.employeeId}</div></div>
            <button onClick={() => { navigator.clipboard?.writeText(done.employeeId); setCopied(true); setTimeout(() => setCopied(false), 1500); }} className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? "Copied" : "Copy"}</button>
          </div>
          <div className="px-4 py-2.5"><div className="text-[11px] uppercase tracking-wide text-slate-400">Email</div><div className="text-slate-700 dark:text-slate-200">{done.email}</div></div>
        </div>
        <p className="text-xs text-slate-500">Share the Employee ID + your enterprise code with them. They'll set their own password at sign-up.</p>
      </Modal>
    );
  }

  return (
    <Modal title="Add employee" onClose={onClose} footer={
      <>
        <button onClick={onClose} className="text-sm px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition">Cancel</button>
        <button onClick={() => { if (!form.firstName.trim() || !form.lastName.trim() || !form.email.trim()) return setErr("Name and email are required"); mutate(form); }} disabled={loading} className="text-sm px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white transition">{loading ? "Adding…" : "Add employee"}</button>
      </>
    }>
      {err && <p className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{err}</p>}
      <div className="grid grid-cols-2 gap-3">
        <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">First name *</label><input value={form.firstName} onChange={(e) => set("firstName", e.target.value)} className="w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" /></div>
        <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Last name *</label><input value={form.lastName} onChange={(e) => set("lastName", e.target.value)} className="w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" /></div>
      </div>
      <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Work email *</label><input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="name@company.com" className="w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Employee ID</label><input value={form.employeeId} onChange={(e) => set("employeeId", e.target.value)} placeholder="Auto-generated" className="w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" /></div>
        <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Role</label>
          <select value={form.role} onChange={(e) => set("role", e.target.value)} className="w-full text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500">
            {(roles ?? [{ name: "employee" }]).map((r) => <option key={r.id ?? r.name} value={r.name}>{r.name.replace("_", " ")}</option>)}
          </select>
        </div>
      </div>
    </Modal>
  );
}

export default function Members() {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [showModal, setShowModal] = useState(false);
  const { data: members, loading, refetch } = useApi(() => enterprise.users.list(), [], { pollingInterval: 60000 });
  const { data: roles } = useApi(() => enterprise.roles.list(), []);
  const { run, busy } = useAction();
  const { user: me } = useUser();
  const [ask, setAsk] = useState(null); // { kind: "remove" | "mfa" | "suspend", user }
  const sendAccess = (u) => run(() => enterprise.users.sendAccess(u.id), (r) => ({
    invited: `Joining instructions sent to ${u.email}`, sso: `Single sign-on instructions sent to ${u.email}`,
  }[r.kind] ?? `Password link and employee ID sent to ${u.email}`));
  const { mutate: toggle } = useMutation((id) => enterprise.users.toggleStatus(id), { onSuccess: () => { toast({ message: "Member updated", type: "success" }); refetch(); }, onError: (e) => toast({ message: e?.message ?? "Failed", type: "error" }) });

  const all = members ?? [];
  const filtered = useMemo(() => all.filter((u) => !search || u.fullName?.toLowerCase().includes(search.toLowerCase()) || u.email?.toLowerCase().includes(search.toLowerCase())), [all, search]);

  const memberStatus = (u) => {
    if (u.status === "invited") return { label: "Invited", variant: "warning" };
    if (!u.isActive) return { label: "Suspended", variant: "danger" };
    return { label: "Active", variant: "success" };
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Members" subtitle="Provision employees and issue Employee IDs for your enterprise."
        actions={<button onClick={() => setShowModal(true)} className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm px-4 py-2 rounded-lg transition"><Plus size={15} /> Add employee</button>}
      />
      {ask?.kind === "remove" && (
        <ConfirmDialog title={`Remove ${ask.user.fullName}?`} confirmLabel="Remove" onClose={() => setAsk(null)}
          onConfirm={async () => { await run(() => enterprise.users.delete(ask.user.id), "Member removed"); setAsk(null); }}>
          <p>They are signed out and can&apos;t sign in again. Their past work (deals, documents, approvals) stays, and their email address can be invited again.</p>
          <p>To block someone for a while instead, suspend them.</p>
        </ConfirmDialog>
      )}
      {ask?.kind === "mfa" && (
        <ConfirmDialog title={`Reset two-factor for ${ask.user.fullName}?`} confirmLabel="Reset two-factor" onClose={() => setAsk(null)}
          onConfirm={async () => { await run(() => enterprise.users.resetMfa(ask.user.id), "Two-factor reset"); setAsk(null); }}>
          <p>Do this when someone has lost their phone and has no recovery codes. They are signed out everywhere and can then sign in with their password and employee ID only, until they turn two-factor on again.</p>
          <p>Make sure it is really them asking.</p>
        </ConfirmDialog>
      )}
      {showModal && <AddMemberModal roles={roles} onClose={() => setShowModal(false)} onCreated={refetch} />}

      {loading && all.length === 0 ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">{[...Array(4)].map((_, i) => <SkeletonCard key={i} />)}</div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Stat label="Members" value={all.length} icon={Users} color="indigo" />
          <Stat label="Active" value={all.filter((u) => u.status === "active" && u.isActive).length} icon={CheckCircle2} color="emerald" />
          <Stat label="Invited" value={all.filter((u) => u.status === "invited").length} icon={Mail} color="amber" />
          <Stat label="Suspended" value={all.filter((u) => !u.isActive).length} icon={Ban} color="red" />
        </div>
      )}

      <Card>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{filtered.length} member{filtered.length !== 1 ? "s" : ""}</h3>
          <div className="flex items-center gap-1.5 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1 bg-white dark:bg-slate-900">
            <Search size={13} className="text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className="text-sm bg-transparent outline-none text-slate-900 dark:text-white w-36" />
          </div>
        </div>
        {loading && all.length === 0 ? <div className="p-5"><SkeletonTable rows={6} /></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  {["Employee", "Role", "Status", "Actions"].map((h) => (
                    <th key={h} className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.length === 0 ? (
                  <tr><td colSpan={4} className="py-10 text-center text-sm text-slate-500">No members found.</td></tr>
                ) : filtered.map((u) => {
                  const st = memberStatus(u);
                  return (
                    <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900 dark:text-white">{u.fullName}</div>
                        <div className="text-xs text-slate-400">{u.email}{u.employeeId && <> · <span className="font-mono">{u.employeeId}</span></>}{u.mfaEnabled && " · two-factor on"}</div>
                      </td>
                      <td className="px-5 py-3 capitalize text-slate-600 dark:text-slate-300">{u.role?.name?.replace("_", " ") ?? "—"}</td>
                      <td className="px-5 py-3"><StatusBadge label={st.label} variant={st.variant} dot /></td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-1.5">
                          {u.isActive && <button type="button" disabled={busy} onClick={() => sendAccess(u)} title={u.status === "invited" ? "Email the joining instructions again" : "Email a password link and their employee ID"} aria-label={`Email sign-in help to ${u.fullName}`} className="p-1.5 rounded-lg text-slate-400 hover:text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:hover:bg-teal-900/20 transition"><KeyRound size={14} /></button>}
                          {u.mfaEnabled && u.id !== (me?.id ?? me?.userId) && <button type="button" onClick={() => setAsk({ kind: "mfa", user: u })} title="Reset two-factor" aria-label={`Reset two-factor for ${u.fullName}`} className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20 transition"><ShieldOff size={14} /></button>}
                          {u.id !== (me?.id ?? me?.userId) && (
                            <>
                              <button type="button" onClick={() => toggle(u.id)} title={u.isActive ? "Suspend" : "Activate"} aria-label={`${u.isActive ? "Suspend" : "Activate"} ${u.fullName}`} className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20 transition">{u.isActive ? <Ban size={14} /> : <CheckCircle2 size={14} />}</button>
                              <button type="button" onClick={() => setAsk({ kind: "remove", user: u })} title="Remove" aria-label={`Remove ${u.fullName}`} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition"><Trash2 size={14} /></button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
