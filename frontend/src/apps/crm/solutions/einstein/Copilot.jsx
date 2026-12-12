import { useState, useRef, useEffect } from "react";
import { Send, Loader2 } from "lucide-react";
import { useMutation } from "../../../../hooks/useApi";
import { crm } from "../../../../services/api";
import { SolutionShell, Section } from "../../components/crm-ui";

const SUGGESTIONS = [
  "How healthy is my pipeline?",
  "Which customers are at risk of churn?",
  "How do I qualify this lead?",
  "Help me with my forecast",
];

// Minimal **bold** + newline renderer for the AI reply.
function Rich({ text }) {
  return (
    <>
      {text.split("\n").map((line, i) => (
        <p key={i} className={line.trim() === "" ? "h-2" : "mb-1 last:mb-0"}>
          {line.split(/(\*\*[^*]+\*\*)/g).map((part, j) =>
            part.startsWith("**") && part.endsWith("**")
              ? <strong key={j} className="font-semibold text-slate-900 dark:text-white">{part.slice(2, -2)}</strong>
              : <span key={j}>{part}</span>
          )}
        </p>
      ))}
    </>
  );
}

export default function Copilot() {
  const [messages, setMessages] = useState([
    { role: "assistant", text: "Ask about pipeline health, customers at risk, lead qualification or the forecast." },
  ]);
  const [input, setInput] = useState("");
  const scrollRef = useRef(null);
  const { mutate, loading } = useMutation((message) => crm.ai.chat({ message }), {
    onSuccess: (r) => setMessages((m) => [...m, { role: "assistant", text: r?.reply ?? "…" }]),
    onError: () => setMessages((m) => [...m, { role: "assistant", text: "ExecAI couldn't answer that. Try again." }]),
  });

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, [messages, loading]);

  const send = (text) => {
    const msg = (text ?? input).trim();
    if (!msg || loading) return;
    setMessages((m) => [...m, { role: "user", text: msg }]);
    setInput("");
    mutate(msg);
  };

  return (
    <SolutionShell solutionId="einstein" title="ExecAI for Sales" subtitle="Questions about deals, pipeline and forecast">
      <Section pad={false} className="flex flex-col" >
        <div ref={scrollRef} className="flex-1 max-h-[26rem] overflow-y-auto p-5 space-y-4">
          {messages.map((m, i) => (
            <div key={i} className="text-sm">
              <div className="mb-1 text-xs font-medium text-slate-500 dark:text-slate-400">{m.role === "user" ? "You" : "ExecAI"}</div>
              <div className={m.role === "user" ? "text-slate-900 dark:text-white" : "border-l-2 border-slate-200 pl-3 text-slate-700 dark:border-slate-700 dark:text-slate-200"}>
                <Rich text={m.text} />
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex items-center gap-2 text-xs text-slate-500"><Loader2 size={13} className="animate-spin" /> Working…</div>
          )}
        </div>

        <div className="px-5 pt-3 flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button key={s} onClick={() => send(s)} className="text-xs px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">{s}</button>
          ))}
        </div>

        <div className="p-4 flex items-center gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="Ask a question"
            className="flex-1 text-sm border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2.5 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40" />
          <button onClick={() => send()} disabled={loading || !input.trim()} className="flex items-center gap-1.5 text-sm px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white transition-colors">
            <Send size={15} /> Send
          </button>
        </div>
      </Section>
    </SolutionShell>
  );
}
