import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Trash2, Plus, Pencil, Copy, ExternalLink, BarChart3, Check, Link2 } from "lucide-react";
import { marketing } from "../../../../services/api";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import useRecordFocus from "../../../../hooks/useRecordFocus";
import { useToast } from "../../../../components/ui/Toast";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import { SolutionShell, PrimaryBtn, GhostBtn, Pill, Loading, ErrorNote, Modal, Field, TextInput, RowBtn, Filters, Empty } from "../../components/mkt-ui";
import { platformMeta } from "./platformMeta";

const STATUS = { draft: ["Draft", "slate"], scheduled: ["Scheduled", "sky"], ready: ["Ready to post", "amber"], published: ["Posted", "emerald"] };
const COUNTS = ["reach", "likes", "comments", "shares"];
const when = (d) => new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** Copy, open the platform, post it there, then say so. */
function PostDialog({ post, onClose }) {
  const toast = useToast();
  const { run, busy } = useAction();
  const [links, setLinks] = useState({});
  const [now, setNow] = useState(post);
  const full = post.mediaUrl ? `${post.content}\n${post.mediaUrl}` : post.content;
  const copy = () => navigator.clipboard.writeText(post.content).then(() => toast({ message: "Text copied", type: "success" }), () => toast({ message: "Your browser didn't allow copying. Select the text and copy it.", type: "error" }));
  const mark = async (platform) => {
    const p = await run(() => marketing.social.markPosted(post.id, platform, links[platform]), (r) => (r.status === "published" ? "Posted everywhere" : `Marked as posted on ${platformMeta(platform).name}`));
    if (!p) return;
    setNow(p);
    if (p.status === "published") onClose();
  };
  return (
    <Modal title="Post this" description="Post it on each platform, then mark it here." onClose={onClose} footer={<GhostBtn onClick={onClose}>Close</GhostBtn>}>
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
        <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">{post.content}</p>
        {post.mediaUrl && <a href={post.mediaUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400"><Link2 size={12} /> Image or video</a>}
        <div className="mt-3"><GhostBtn type="button" onClick={copy}><Copy size={14} /> Copy text</GhostBtn></div>
      </div>
      <ul className="space-y-3">
        {post.platforms.map((id) => {
          const m = platformMeta(id);
          const done = now.results[id];
          return (
            <li key={id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <m.Icon size={16} className={m.color} />
                <span className="flex-1 text-sm font-medium text-slate-900 dark:text-white">{m.name}</span>
                {done ? <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400"><Check size={13} /> Posted {when(done.postedAt)}</span>
                  : <a href={m.open(full)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400">Open {m.name}{m.fills ? " with the text" : ""} <ExternalLink size={12} /></a>}
              </div>
              {!done && (
                <div className="mt-2 flex items-center gap-2">
                  <TextInput aria-label={`Link to the ${m.name} post (optional)`} type="url" value={links[id] ?? ""} onChange={(e) => setLinks((p) => ({ ...p, [id]: e.target.value }))} placeholder="Link to the post (optional)" />
                  <span className="shrink-0"><PrimaryBtn type="button" disabled={busy} onClick={() => mark(id)}>Mark as posted</PrimaryBtn></span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

function NumbersDialog({ post, onClose }) {
  const { run, busy } = useAction();
  const posted = post.platforms.filter((p) => post.results[p]);
  const [form, setForm] = useState(() => Object.fromEntries(posted.map((p) => [p, Object.fromEntries(COUNTS.map((k) => [k, post.metrics[p]?.[k] ?? ""]))])));
  const save = async () => { if (await run(() => marketing.social.saveMetrics(post.id, form), "Numbers saved")) onClose(); };
  return (
    <Modal title="How did it do?" description="Copy the numbers each platform shows for this post." onClose={onClose}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</PrimaryBtn></>}>
      {posted.map((p) => (
        <fieldset key={p}>
          <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">{platformMeta(p).name}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {COUNTS.map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><TextInput type="number" min={0} value={form[p][k]} onChange={(e) => setForm((f) => ({ ...f, [p]: { ...f[p], [k]: e.target.value } }))} /></Field>)}
          </div>
        </fieldset>
      ))}
    </Modal>
  );
}

export default function Calendar() {
  const focus = useRecordFocus("open"); // from search, or from a reminder
  const navigate = useNavigate();
  const { run } = useAction();
  const [filter, setFilter] = useState("all");
  const [dialog, setDialog] = useState(null); // { kind, id }
  const { data, loading, error } = useApi(() => marketing.social.posts({ limit: 300 }), [], { pollingInterval: 60000 });
  const posts = data ?? [];
  const order = { ready: 0, scheduled: 1, draft: 2, published: 3 };
  const shown = (filter === "all" ? posts : posts.filter((p) => p.status === filter))
    .toSorted((a, b) => order[a.status] - order[b.status] || (a.status === "scheduled" ? new Date(a.scheduledAt) - new Date(b.scheduledAt) : new Date(b.publishedAt ?? b.createdAt) - new Date(a.publishedAt ?? a.createdAt)));
  const open = posts.find((p) => p.id === dialog?.id);
  const close = () => setDialog(null);

  return (
    <SolutionShell solutionId="social" title="Calendar" subtitle="What to post next, what's planned, and what went out"
      actions={<PrimaryBtn onClick={() => navigate("/marketing/social")}><Plus size={14} /> New post</PrimaryBtn>}>
      {open && dialog.kind === "post" && <PostDialog post={open} onClose={close} />}
      {open && dialog.kind === "numbers" && <NumbersDialog post={open} onClose={close} />}
      {open && dialog.kind === "delete" && (
        <ConfirmDialog title="Delete this post?" onClose={close} onConfirm={async () => { await run(() => marketing.social.deletePost(open.id), "Post deleted"); close(); }}>
          <p>It is removed from ExecUI, with any numbers you recorded. Posts already on a platform stay there.</p>
        </ConfirmDialog>
      )}
      <Filters value={filter} onChange={setFilter} items={[{ id: "all", label: "All", count: posts.length }, ...Object.entries(STATUS).map(([id, [label]]) => ({ id, label, count: posts.filter((p) => p.status === id).length }))]} />
      <ErrorNote error={error} />
      {loading && !data ? <Loading table /> : (
        <div className="space-y-2.5">
          {shown.map((p) => {
            const [label, color] = STATUS[p.status] ?? STATUS.draft;
            const numbers = Object.values(p.metrics);
            const started = Object.keys(p.results).length > 0;
            return (
              <div key={p.id} data-record-id={p.id} className={focus.className(p.id, "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4")}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="text-sm text-slate-800 dark:text-slate-100 line-clamp-2 whitespace-pre-wrap">{p.content}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <Pill color={color}>{label}</Pill>
                      {p.platforms.map((id) => {
                        const m = platformMeta(id); const r = p.results[id];
                        const icon = <m.Icon size={14} className={`${m.color} ${started && !r ? "opacity-40" : ""}`} />;
                        return r?.url ? <a key={id} href={r.url} target="_blank" rel="noopener noreferrer" title={`Open on ${m.name}`} aria-label={`Open on ${m.name}`}>{icon}</a> : <span key={id} title={started ? `${m.name}: ${r ? "posted" : "not posted yet"}` : m.name}>{icon}</span>;
                      })}
                      {p.status === "published" ? <span>{when(p.publishedAt)}</span> : p.scheduledAt && <span>{p.status === "scheduled" ? "for" : "was due"} {when(p.scheduledAt)}</span>}
                      {p.authorName && <span>by {p.authorName}</span>}
                    </div>
                    {numbers.length > 0 && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{COUNTS.map((k) => `${numbers.reduce((a, m) => a + (m[k] || 0), 0).toLocaleString()} ${k}`).join(" · ")}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {p.status !== "published" && <PrimaryBtn type="button" onClick={() => setDialog({ kind: "post", id: p.id })}>Post</PrimaryBtn>}
                    {started && <RowBtn icon={BarChart3} label="Record how it did" onClick={() => setDialog({ kind: "numbers", id: p.id })} />}
                    {!started && <RowBtn icon={Pencil} label="Edit" onClick={() => navigate(`/marketing/social?edit=${p.id}`)} />}
                    <RowBtn icon={Trash2} danger label="Delete" onClick={() => setDialog({ kind: "delete", id: p.id })} />
                  </div>
                </div>
              </div>
            );
          })}
          {shown.length === 0 && <Empty>{posts.length ? "No posts with this status." : "No posts yet. Write one in the composer."}</Empty>}
        </div>
      )}
    </SolutionShell>
  );
}
