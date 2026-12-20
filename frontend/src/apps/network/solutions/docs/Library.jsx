import { useState } from "react";
import { BookOpen, Library as LibraryIcon, Pencil, Plus, Search, Trash2 } from "lucide-react";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import RowBtn from "../../../../components/ui/RowBtn";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { network } from "../../../../services/api";
import { SolutionShell, Section, Loading, ErrorNote, Pill, Modal, Field, TextInput, TextArea, SelectInput, PrimaryBtn, GhostBtn, fmtDate } from "../../components/net-ui";

function DocDialog({ doc, categories, onClose, onSaved }) {
  const [f, setF] = useState({ title: doc?.title ?? "", category: doc?.category ?? categories[0], body: doc?.body ?? "" });
  const { run, busy } = useAction();
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    const saved = await run(() => (doc ? network.docs.update(doc.id, f) : network.docs.create(f)), "Document saved");
    if (saved) { onSaved(saved.id); onClose(); }
  };
  return (
    <Modal title={doc ? "Edit document" : "New document"} onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn type="button" onClick={onClose}>Cancel</GhostBtn><PrimaryBtn type="submit" form="doc-form" color="teal" disabled={busy}>{busy ? "Saving…" : "Save"}</PrimaryBtn></>}>
      <form id="doc-form" onSubmit={save} className="space-y-4">
        <Field label="Title"><TextInput value={f.title} onChange={set("title")} maxLength={160} placeholder="What to do when the internet goes down" required autoFocus /></Field>
        <Field label="Category"><SelectInput value={f.category} onChange={set("category")}>{categories.map((c) => <option key={c}>{c}</option>)}</SelectInput></Field>
        <Field label="Text"><TextArea rows={12} value={f.body} onChange={set("body")} maxLength={50000} required /></Field>
        <p className="text-xs text-slate-500 dark:text-slate-400">Don't write passwords here. Everyone who can open Network can read it.</p>
      </form>
    </Modal>
  );
}

export default function Library() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null); // "new" or a document
  const [removing, setRemoving] = useState(null);
  const { run } = useAction();
  const { data, loading, error } = useApi(() => network.docs.list(), [], { pollingInterval: 300000 });

  const all = data?.docs ?? [];
  const used = ["All", ...new Set(all.map((d) => d.category))];
  const q = query.trim().toLowerCase();
  const filtered = all.filter((d) => (category === "All" || d.category === category) && (!q || `${d.title}\n${d.body}`.toLowerCase().includes(q)));
  const doc = filtered.find((d) => d.id === selected) ?? filtered[0];

  return (
    <SolutionShell solutionId="docs" title="Documentation" subtitle="What your team needs to know to run and repair the network"
      actions={<PrimaryBtn color="teal" disabled={!data} onClick={() => setEditing("new")}><Plus size={14} /> New document</PrimaryBtn>}>
      <ErrorNote error={error} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Section title="Library" icon={LibraryIcon} pad={false}>
          <div className="space-y-3 border-b border-slate-100 p-4 dark:border-slate-800">
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
              <Search size={14} className="text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents…" aria-label="Search documents" className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none dark:text-white" />
            </div>
            {used.length > 2 && (
              <div className="flex flex-wrap gap-1.5">
                {used.map((c) => (
                  <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={`rounded-full border px-2 py-0.5 text-xs transition ${category === c ? "border-teal-600 bg-teal-600 text-white" : "border-slate-200 text-slate-600 hover:border-teal-400 dark:border-slate-700 dark:text-slate-300"}`}>{c}</button>
                ))}
              </div>
            )}
          </div>
          {loading && !data ? <div className="p-4"><Loading rows={3} /></div> : (
            <div className="max-h-[30rem] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {!filtered.length ? <p className="px-4 py-10 text-center text-sm text-slate-500">{all.length ? "No document matches." : "No documents yet."}</p> : filtered.map((d) => (
                <button key={d.id} type="button" onClick={() => setSelected(d.id)} className={`w-full px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/40 ${doc?.id === d.id ? "bg-teal-50/50 dark:bg-teal-500/5" : ""}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-slate-900 dark:text-white">{d.title}</span>
                    <Pill>{d.category}</Pill>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">{d.body}</span>
                </button>
              ))}
            </div>
          )}
        </Section>

        <Section title={doc?.title ?? "Document"} icon={BookOpen} className="lg:col-span-2"
          subtitle={!doc ? "" : doc.generated ? "Written by ExecUI from your current inventory" : `Updated ${fmtDate(doc.updatedAt)}${doc.author ? ` by ${doc.author}` : ""}`}
          actions={doc && !doc.generated && <><RowBtn icon={Pencil} label="Edit document" onClick={() => setEditing(doc)} /><RowBtn icon={Trash2} label="Delete document" danger onClick={() => setRemoving(doc)} /></>}>
          {loading && !data ? <Loading rows={3} /> : doc ? (
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700 dark:text-slate-300">{doc.body}</div>
          ) : (
            <p className="py-12 text-center text-sm text-slate-500">{all.length ? "Nothing to show for this search." : "Write down the steps for an outage, who to call and who supplies what. A page listing your devices appears here once there are some."}</p>
          )}
        </Section>
      </div>

      {editing && <DocDialog doc={editing === "new" ? null : editing} categories={data.categories} onClose={() => setEditing(null)} onSaved={(id) => { setQuery(""); setCategory("All"); setSelected(id); }} />}
      {removing && (
        <ConfirmDialog title={`Delete "${removing.title}"?`} onClose={() => setRemoving(null)}
          onConfirm={async () => { if (await run(() => network.docs.delete(removing.id), "Document deleted")) setRemoving(null); }}>
          <p>This can't be undone.</p>
        </ConfirmDialog>
      )}
    </SolutionShell>
  );
}
