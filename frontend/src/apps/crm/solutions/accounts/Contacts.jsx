import { useState, useMemo } from "react";
import { Contact as ContactIcon, Plus, Search, Trash2, Mail, LifeBuoy, Pencil, Phone } from "lucide-react";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { crm, helpdesk } from "../../../../services/api";
import { Link } from "react-router-dom";
import useRecordFocus from "../../../../hooks/useRecordFocus";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import ContactDialog from "../../components/ContactDialog";
import { SolutionShell, MetricGrid, Section, Loading, ErrorNote, PrimaryBtn, RowBtn, fmtNum, fmtDate } from "../../components/crm-ui";

export default function Contacts() {
  const { run } = useAction();
  // A contact followed from global search lands on its row.
  const focus = useRecordFocus();
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState(null);     // { contact } to edit, {} for a new one
  const [removing, setRemoving] = useState(null);
  const { data: contacts, loading, error } = useApi(() => crm.customers.list(), [], { pollingInterval: 120000 });

  // One request for the open queue, indexed by contact — cheaper and simpler than
  // a request per row, and it refreshes with everything else.
  const { data: openTickets } = useApi(() => helpdesk.tickets.list({ status: "open", limit: 200 }), []);
  const ticketCounts = useMemo(() => {
    const byContact = new Map();
    for (const t of openTickets ?? []) {
      if (!t.contactId) continue;
      byContact.set(t.contactId, (byContact.get(t.contactId) ?? 0) + 1);
    }
    return byContact;
  }, [openTickets]);

  const all = useMemo(() => contacts ?? [], [contacts]);
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return all.filter((c) => !q || [c.name, c.email, c.phone, c.company, c.jobTitle].some((v) => v?.toLowerCase().includes(q)));
  }, [all, search]);

  const metrics = [
    { label: "Contacts", value: fmtNum(all.length), icon: ContactIcon, color: "sky" },
    { label: "Companies", value: fmtNum(new Set(all.map((c) => c.company?.toLowerCase()).filter(Boolean)).size), icon: ContactIcon, color: "sky" },
    { label: "With open tickets", value: fmtNum(all.filter((c) => ticketCounts.get(c.id)).length), icon: LifeBuoy, color: "rose" },
    { label: "Missing an email", value: fmtNum(all.filter((c) => !c.email).length), icon: Mail, color: "amber" },
  ];

  return (
    <SolutionShell solutionId="accounts" title="Contacts" subtitle="The people behind every account"
      actions={<PrimaryBtn color="sky" onClick={() => setDialog({})}><Plus size={15} /> New contact</PrimaryBtn>}>
      {dialog && <ContactDialog contact={dialog.contact} onClose={() => setDialog(null)} />}
      {removing && (
        <ConfirmDialog title="Delete this contact?" confirmLabel="Delete contact" onClose={() => setRemoving(null)}
          onConfirm={async () => { await run(() => crm.customers.delete(removing.id), "Contact deleted"); setRemoving(null); }}>
          <p><strong>{removing.name}</strong> will be removed from your contacts and marketing audiences. Deals and tickets stay, without a link to this person.</p>
        </ConfirmDialog>
      )}
      <ErrorNote error={error} />
      <MetricGrid items={metrics} cols={4} loading={loading && all.length === 0} />

      <Section title={`${fmtNum(filtered.length)} Contacts`} icon={ContactIcon} pad={false}
        actions={
          <div className="flex items-center gap-1.5 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1 bg-white dark:bg-slate-900">
            <Search size={13} className="text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" aria-label="Search contacts" className="text-sm bg-transparent outline-none text-slate-900 dark:text-white w-32" />
          </div>
        }>
        {loading && all.length === 0 ? <Loading table /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800">
                  {["Name", "Company", "Email", "Phone", "Support", "Added", ""].map((h) => (
                    <th key={h} className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-500">{all.length ? "No contacts match." : "No contacts yet. Add the first one."}</td></tr>
                ) : filtered.map((c) => {
                  const tickets = ticketCounts.get(c.id) ?? 0;
                  return (
                    <tr key={c.id} data-record-id={c.id} className={focus.className(c.id, "hover:bg-slate-50 dark:hover:bg-slate-800/40 transition")}>
                      <td className="px-5 py-3">
                        <button type="button" onClick={() => setDialog({ contact: c })} className="font-medium text-left text-slate-900 hover:underline dark:text-white">{c.name}</button>
                        {c.jobTitle && <div className="text-xs text-slate-400">{c.jobTitle}</div>}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{c.company ?? "—"}</td>
                      <td className="px-5 py-3 text-slate-500">{c.email ? <a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a> : "—"}</td>
                      <td className="px-5 py-3 text-slate-500">{c.phone ? <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1.5 hover:underline"><Phone size={12} className="text-slate-400" />{c.phone}</a> : "—"}</td>
                      <td className="px-5 py-3">
                        {tickets ? (
                          <Link to={`/helpdesk?contact=${c.id}`}
                            className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:text-rose-500 dark:bg-rose-500/10 dark:text-rose-400">
                            <LifeBuoy size={10} /> {tickets} open
                          </Link>
                        ) : <span className="text-xs text-slate-300 dark:text-slate-600">—</span>}
                      </td>
                      <td className="px-5 py-3 text-slate-400 text-xs">{fmtDate(c.createdAt)}</td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <RowBtn icon={Pencil} label={`Edit ${c.name}`} onClick={() => setDialog({ contact: c })} />
                        <RowBtn icon={Trash2} danger label={`Delete ${c.name}`} onClick={() => setRemoving(c)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </SolutionShell>
  );
}
