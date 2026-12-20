import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Copy, Share2 } from "lucide-react";
import { useToast } from "../../../../components/ui/Toast";
import useAction from "../../../../hooks/useAction";
import { marketing } from "../../../../services/api";
import { SolutionShell, Section, Field, TextArea, PrimaryBtn, GhostBtn, Filters, Empty } from "../../components/mkt-ui";

const MODES = [{ id: "email", label: "Email" }, { id: "social", label: "Social post" }, { id: "ads", label: "Ad" }, { id: "content", label: "Content brief" }, { id: "campaign", label: "Campaign plan" }];

export default function ContentGeneration() {
  const toast = useToast();
  const navigate = useNavigate();
  const { run, busy } = useAction();
  const [mode, setMode] = useState("email");
  const [prompt, setPrompt] = useState("");
  const [draft, setDraft] = useState(null); // { title, copy, mode }
  const write = async () => { const r = await run(() => marketing.ai.generate({ mode, prompt })); if (r) setDraft({ ...r, mode }); };
  const copy = () => navigator.clipboard.writeText(draft.copy).then(() => toast({ message: "Copied", type: "success" }), () => toast({ message: "Your browser didn't allow copying. Select the text and copy it.", type: "error" }));

  return (
    <SolutionShell solutionId="einstein" title="Content Drafts" subtitle="A first draft to edit. Check names, prices and claims before you use it.">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="What do you need?">
          <div className="space-y-4">
            <Filters items={MODES} value={mode} onChange={setMode} />
            <Field label="Describe it"><TextArea rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Who it's for, what you're offering, and what they should do next" /></Field>
            <PrimaryBtn disabled={busy || !prompt.trim()} onClick={write}>{busy ? "Writing…" : draft ? "Write again" : "Write a draft"}</PrimaryBtn>
          </div>
        </Section>
        <Section title={draft?.title ?? "Draft"} actions={draft && (
          <>
            <GhostBtn onClick={copy}><Copy size={14} /> Copy</GhostBtn>
            {draft.mode === "social" && <PrimaryBtn onClick={() => navigate("/marketing/social", { state: { content: draft.copy, source: "einstein" } })}><Share2 size={14} /> Use in a post</PrimaryBtn>}
          </>
        )}>
          {draft ? <TextArea rows={16} aria-label="Draft" value={draft.copy} onChange={(e) => setDraft((d) => ({ ...d, copy: e.target.value }))} /> : <Empty>Your draft appears here, written by AI.</Empty>}
        </Section>
      </div>
    </SolutionShell>
  );
}
