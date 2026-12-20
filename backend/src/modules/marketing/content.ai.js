/** Draft marketing copy with ExecAI, or say it isn't available. Nothing canned is returned. */
import { assistText } from "../../lib/aiAssist.js";
import { ValidationError } from "../../lib/errors.js";

const MODES = {
  content: ["Content brief", "Write a content brief: the reader, the one message, an outline of 3 to 5 points, and a suggested opening paragraph."],
  campaign: ["Campaign plan", "Write a short campaign plan: the goal, who it's for, the channels with one action each, the timing, and how to tell if it worked."],
  social: ["Social posts", "Write three social posts: one for LinkedIn, one for Instagram and one for X (under 280 characters). Label each."],
  ads: ["Ad copy", "Write four ad variations. Give each a headline (up to 30 characters) and a description (up to 90 characters)."],
  email: ["Email", "Write one marketing email: a subject line, a preview line, and a body of at most 150 words with one clear call to action."],
};

export async function generate(tenantId, body = {}) {
  const brief = String(body.prompt ?? "").trim().slice(0, 3000);
  if (!brief) throw new ValidationError("Describe what you need first");
  const [label, task] = MODES[body.mode] ?? MODES.content;
  const copy = await assistText({
    tenantId,
    system: `You are a marketing copywriter. ${task} Use only facts in the brief. Never invent numbers, customers, quotes, prices or guarantees; where one is needed, leave a [placeholder]. Plain text, no preamble.`,
    user: brief, maxTokens: 700, fallback: () => null,
  });
  if (!copy?.trim()) throw Object.assign(new Error("ExecAI isn't available right now. Please try again later."), { status: 503 });
  return { title: `${label}: ${brief.length > 60 ? `${brief.slice(0, 57)}…` : brief}`, copy: copy.trim() };
}
