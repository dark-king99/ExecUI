import { useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams, Link } from "react-router-dom";
import { CalendarClock, Save, ArrowRight, PenLine } from "lucide-react";
import { marketing } from "../../../../services/api";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { SolutionShell, Section, Field, TextArea, TextInput, PrimaryBtn, GhostBtn, Loading, ErrorNote } from "../../components/mkt-ui";
import { platformMeta, toLocalInput } from "./platformMeta";

const SOURCE = { einstein: "ExecAI", engagement: "Content Studio" };
const CALENDAR = "/marketing/social/calendar";

function Editor({ post, incoming, platforms, accounts }) {
  const navigate = useNavigate();
  const { run, busy } = useAction();
  const { run: ask, busy: improving } = useAction();
  const [error, setError] = useState(null);
  const [form, setForm] = useState(() => ({
    content: post?.content ?? incoming.content ?? "", mediaUrl: post?.mediaUrl ?? incoming.mediaUrl ?? "",
    platforms: post?.platforms ?? [...new Set(accounts.map((a) => a.platform))], at: toLocalInput(post?.scheduledAt),
  }));
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const toggle = (id) => set("platforms", form.platforms.includes(id) ? form.platforms.filter((x) => x !== id) : [...form.platforms, id]);
  const tooLong = form.platforms.map(platformMeta).filter((m) => m.max && form.content.length > m.max);

  const save = async (mode) => {
    setError(null);
    if (!form.content.trim()) return setError("Write something first.");
    if (!form.platforms.length) return setError("Choose at least one platform.");
    if (mode === "schedule" && !(new Date(form.at) > new Date())) return setError("Choose a time in the future.");
    const data = {
      content: form.content, mediaUrl: form.mediaUrl, platforms: form.platforms, source: incoming.source,
      scheduledAt: mode === "schedule" ? new Date(form.at).toISOString() : null, ready: mode === "ready",
    };
    const saved = await run(() => (post ? marketing.social.updatePost(post.id, data) : marketing.social.createPost(data)),
      { schedule: "Scheduled. You'll get a reminder when it's time to post.", draft: "Draft saved", ready: null }[mode]);
    if (saved) navigate(mode === "ready" ? `${CALENDAR}?open=${saved.id}` : CALENDAR);
  };
  const improve = async () => {
    const r = await ask(() => marketing.social.improve({ content: form.content, platform: form.platforms[0] }), "Rewritten. Check it before you use it.");
    if (r) set("content", r.content);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <div className="lg:col-span-2 space-y-4">
        {SOURCE[incoming.source] && <p className="text-xs text-slate-500">Brought in from {SOURCE[incoming.source]}.</p>}
        <ErrorNote error={error} />
        <Section title={post ? "Edit post" : "Post"}>
          <div className="space-y-3">
            <Field label="Text"><TextArea rows={8} value={form.content} onChange={(e) => set("content", e.target.value)} placeholder="What do you want to share?" /></Field>
            <div className="flex items-center justify-between gap-3">
              <span className={`text-xs ${tooLong.length ? "text-amber-700 dark:text-amber-400" : "text-slate-400"}`}>
                {form.content.length} characters{tooLong.length > 0 && `. Too long for ${tooLong.map((m) => `${m.name} (${m.max.toLocaleString()})`).join(", ")}`}
              </span>
              <GhostBtn type="button" onClick={improve} disabled={improving || !form.content.trim()}><PenLine size={14} /> {improving ? "Rewriting…" : "Improve with AI"}</GhostBtn>
            </div>
            <Field label="Link to an image or video (optional)"><TextInput type="url" value={form.mediaUrl} onChange={(e) => set("mediaUrl", e.target.value)} placeholder="https://" /></Field>
          </div>
        </Section>
      </div>

      <div className="space-y-4">
        <Section title="Platforms">
          <div className="space-y-1.5">
            {platforms.map((p) => {
              const m = platformMeta(p.id);
              const mine = accounts.filter((a) => a.platform === p.id).map((a) => `@${a.handle}`).join(", ");
              return (
                <label key={p.id} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 transition ${form.platforms.includes(p.id) ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-500/10" : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"}`}>
                  <input type="checkbox" checked={form.platforms.includes(p.id)} onChange={() => toggle(p.id)} className="accent-indigo-600" />
                  <m.Icon size={16} className={m.color} />
                  <span className="flex-1 text-sm text-slate-700 dark:text-slate-200">{m.name}</span>
                  <span className="max-w-28 truncate text-[11px] text-slate-400">{mine}</span>
                </label>
              );
            })}
          </div>
          {!accounts.length && <p className="mt-3 text-xs text-slate-500">Add your pages under <Link to="/marketing/social/accounts" className="font-medium text-indigo-600 dark:text-indigo-400">Accounts</Link> to keep track of followers.</p>}
        </Section>

        <Section title="When">
          <div className="space-y-3">
            <Field label="Remind me to post at"><TextInput type="datetime-local" value={form.at} onChange={(e) => set("at", e.target.value)} /></Field>
            <div className="flex flex-col gap-2 [&>button]:justify-center">
              {form.at
                ? <PrimaryBtn type="button" onClick={() => save("schedule")} disabled={busy}><CalendarClock size={14} /> Schedule</PrimaryBtn>
                : <PrimaryBtn type="button" onClick={() => save("ready")} disabled={busy}><ArrowRight size={14} /> Post now</PrimaryBtn>}
              <GhostBtn type="button" onClick={() => save("draft")} disabled={busy}><Save size={14} /> Save draft</GhostBtn>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">You post it yourself: the next screen copies the text and opens each platform. ExecUI doesn&apos;t post for you.</p>
          </div>
        </Section>
      </div>
    </div>
  );
}

export default function Composer() {
  const incoming = useLocation().state || {}; // { content, source, mediaUrl } from ExecAI or Content Studio
  const [params] = useSearchParams();
  const id = params.get("edit");
  const { data: platforms, error } = useApi(() => marketing.social.platforms(), []);
  const { data: accounts } = useApi(() => marketing.social.accounts(), []);
  const [post, setPost] = useState(null);
  const [missing, setMissing] = useState(null);
  useEffect(() => {
    let live = true;
    setPost(null); setMissing(null);
    if (id) marketing.social.post(id).then((p) => live && setPost(p), (e) => live && setMissing(e.message));
    return () => { live = false; };
  }, [id]);
  return (
    <SolutionShell solutionId="social" title="Composer" subtitle="Write once, then post it on each platform">
      <ErrorNote error={error ?? missing} />
      {!platforms || !accounts || (id && !post && !missing) ? <Loading rows={3} />
        : <Editor key={post?.id ?? "new"} post={post} incoming={incoming} platforms={platforms.platforms} accounts={accounts} />}
    </SolutionShell>
  );
}
