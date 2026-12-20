/**
 * The social platforms ExecUI plans posts for.
 *
 * ExecUI doesn't post to them: each one needs its own approved developer app.
 * It writes, schedules and reminds; a person posts and records the result.
 */
export const PLATFORMS = [
  { id: "facebook", name: "Facebook" },
  { id: "instagram", name: "Instagram" },
  { id: "whatsapp", name: "WhatsApp" },
  { id: "x", name: "X (Twitter)" },
  { id: "linkedin", name: "LinkedIn" },
  { id: "tiktok", name: "TikTok" },
  { id: "youtube", name: "YouTube" },
];

const BY_ID = new Map(PLATFORMS.map((p) => [p.id, p]));
export const isPlatform = (id) => BY_ID.has(id);
export const platformName = (id) => BY_ID.get(id)?.name ?? id;
