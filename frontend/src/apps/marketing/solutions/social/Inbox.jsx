import { useState } from "react";
import { Reply, Archive, ArchiveRestore, Smile, Frown, MessageCircle, PenLine, Plus, Copy } from "lucide-react";
import { marketing } from "../../../../services/api";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { useToast } from "../../../../components/ui/Toast";
import { SolutionShell, MetricGrid, PrimaryBtn, GhostBtn, Pill, Loading, ErrorNote, Modal, Field, TextInput, TextArea, SelectInput, RowBtn, Filters, Empty, fmtNum } from "../../components/mkt-ui";
import { platformMeta, PLATFORM_META } from "./platformMeta";

const KIND = { comment: "Comment", mention: "Mention", dm: "Direct message", review: "Review" };
const MOOD = { positive: ["Positive", "emerald"], neutral: ["Neutral", "slate"], negative: ["Negative", "rose"] };

function AddDialog({ onClose }) {
  const { run, busy } = useAction();
  const [form, setForm] = useState({ platform: "facebook", kind: "comment", authorName: "", authorHandle: "", text: "", sentiment: "neutral" });
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => { if (await run(() => marketing.social.addEngagement(form), "Message added")) onClose(); };
  const pick = (k, options) => <SelectInput value={form[k]} onChange={set(k)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectInput>;
  return (
    <Modal title="Add a message" description="Log a comment or message from one of your pages so someone answers it." onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !form.authorName.trim() || !form.text.trim()} onClick={save}>{busy ? "Adding…" : "Add"}</PrimaryBtn></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Platform">{pick("platform", Object.entries(PLATFORM_META).map(([id, m]) => [id, m.name]))}</Field>
        <Field label="Type">{pick("kind", Object.entries(KIND))}</Field>
        <Field label="From"><TextInput value={form.authorName} onChange={set("authorName")} placeholder="Ama Mensah" /></Field>
        <Field label="Handle (optional)"><TextInput value={form.authorHandle} onChange={set("authorHandle")} placeholder="amamensah" /></Field>
      </div>
      <Field label="What they said"><TextArea value={form.text} onChange={set("text")} /></Field>
      <Field label="Tone">{pick("sentiment", Object.entries(MOOD).map(([v, [l]]) => [v, l]))}</Field>
    </Modal>
  );
}

function ReplyDialog({ message, onClose }) {
  const toast = useToast();
  const { run, busy } = useAction();
  const { run: ask, busy: drafting } = useAction();
  const [text, setText] = useState(message.replyText ?? "");
  const m = platformMeta(message.platform);
  const draft = async () => { const r = await ask(() => marketing.social.draftReply(message.id)); if (r) setText(r.reply); };
  const copy = () => navigator.clipboard.writeText(text).then(() => toast({ message: "Reply copied", type: "success" }), () => {});
  const done = async () => { if (await run(() => marketing.social.reply(message.id, text), "Marked as answered")) onClose(); };
  return (
    <Modal title={`Reply to ${message.authorName}`} description={`Write it here, post it on ${m.name}, then mark it as answered.`} onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy || !text.trim()} onClick={done}>{busy ? "Saving…" : "Mark as answered"}</PrimaryBtn></>}>
      <blockquote className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">{message.text}</blockquote>
      <Field label="Your reply"><TextArea value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <GhostBtn type="button" onClick={draft} disabled={drafting}><PenLine size={13} /> {drafting ? "Drafting…" : "Draft with AI"}</GhostBtn>
        <GhostBtn type="button" onClick={copy} disabled={!text.trim()}><Copy size={13} /> Copy</GhostBtn>
        <a href={m.open("")} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-indigo-600 dark:text-indigo-400">Open {m.name}</a>
      </div>
    </Modal>
  );
}

export default function Inbox() {
  const { run } = useAction();
  const [filter, setFilter] = useState("new");
  const [adding, setAdding] = useState(false);
  const [replying, setReplying] = useState(null);
  const { data: s } = useApi(() => marketing.social.engagementStats(), []);
  const { data, loading, error } = useApi(() => marketing.social.engagements(filter === "all" ? {} : { status: filter }), [filter]);
  const items = data ?? [];
  return (
    <SolutionShell solutionId="social" title="Inbox" subtitle="Comments, messages and reviews that need an answer"
      actions={<PrimaryBtn onClick={() => setAdding(true)}><Plus size={14} /> Add message</PrimaryBtn>}>
      {adding && <AddDialog onClose={() => setAdding(false)} />}
      {replying && <ReplyDialog message={replying} onClose={() => setReplying(null)} />}
      <MetricGrid cols={4} items={[
        { label: "Waiting", value: fmtNum(s?.new), icon: MessageCircle },
        { label: "Answered", value: s?.responseRate != null ? `${s.responseRate}%` : "—", icon: Reply },
        { label: "Positive", value: fmtNum(s?.positive), icon: Smile },
        { label: "Negative", value: fmtNum(s?.negative), icon: Frown },
      ]} />
      <Filters value={filter} onChange={setFilter} items={[{ id: "new", label: "Waiting", count: s?.new }, { id: "replied", label: "Answered", count: s?.replied }, { id: "archived", label: "Archived", count: s?.archived }, { id: "all", label: "All", count: s?.total }]} />
      <ErrorNote error={error} />
      {loading && !data ? <Loading rows={3} /> : items.length === 0 ? (
        <Empty>{s?.total ? "Nothing here." : "No messages yet. ExecUI doesn't read your pages, so add the ones that need an answer."}</Empty>
      ) : (
        <div className="space-y-2.5">
          {items.map((e) => {
            const m = platformMeta(e.platform); const [mood, color] = MOOD[e.sentiment] ?? MOOD.neutral;
            return (
              <div key={e.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <m.Icon size={15} className={m.color} aria-label={m.name} />
                  <span className="text-sm font-medium text-slate-900 dark:text-white">{e.authorName}</span>
                  {e.authorHandle && <span>@{e.authorHandle}</span>}
                  <span>{KIND[e.kind]}</span>
                  {e.sentiment !== "neutral" && <Pill color={color}>{mood}</Pill>}
                  <span className="ml-auto">{new Date(e.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                  {e.status === "archived"
                    ? <RowBtn icon={ArchiveRestore} label="Move back" onClick={() => run(() => marketing.social.restore(e.id), "Moved back")} />
                    : <RowBtn icon={Archive} label="Archive" onClick={() => run(() => marketing.social.archive(e.id), "Archived")} />}
                </div>
                <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{e.text}</p>
                {e.replyText && <p className="mt-2 border-l-2 border-slate-200 pl-3 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300"><span className="block text-xs text-slate-400">Your reply</span>{e.replyText}</p>}
                {e.status === "new" && <div className="mt-3"><GhostBtn onClick={() => setReplying(e)}><Reply size={13} /> Reply</GhostBtn></div>}
              </div>
            );
          })}
        </div>
      )}
    </SolutionShell>
  );
}
