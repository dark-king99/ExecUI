import { Facebook, Instagram, Twitter, Linkedin, Youtube, MessageCircle, Music2, Share2 } from "lucide-react";

/**
 * Each platform: how it looks, how long a post may be, and where to post.
 * `open(text)` is the page to post from; `fills` means it arrives filled in.
 */
const q = encodeURIComponent;
export const PLATFORM_META = {
  facebook:  { name: "Facebook",  Icon: Facebook,      color: "text-blue-600 dark:text-blue-400", open: () => "https://www.facebook.com/" },
  instagram: { name: "Instagram", Icon: Instagram,     color: "text-pink-600", max: 2200, open: () => "https://www.instagram.com/" },
  whatsapp:  { name: "WhatsApp",  Icon: MessageCircle, color: "text-emerald-600", fills: true, open: (t) => `https://wa.me/?text=${q(t)}` },
  x:         { name: "X",         Icon: Twitter,       color: "text-slate-800 dark:text-slate-200", max: 280, fills: true, open: (t) => `https://x.com/intent/post?text=${q(t)}` },
  linkedin:  { name: "LinkedIn",  Icon: Linkedin,      color: "text-sky-700 dark:text-sky-400", max: 3000, open: () => "https://www.linkedin.com/feed/" },
  tiktok:    { name: "TikTok",    Icon: Music2,        color: "text-slate-900 dark:text-white", max: 2200, open: () => "https://www.tiktok.com/upload" },
  youtube:   { name: "YouTube",   Icon: Youtube,       color: "text-red-600", max: 5000, open: () => "https://studio.youtube.com/" },
};

export const platformMeta = (id) => PLATFORM_META[id] ?? { name: id, Icon: Share2, color: "text-slate-500", open: () => "about:blank" };

/** A date for <input type="datetime-local">, in the viewer's own time. */
export const toLocalInput = (d) => {
  if (!d) return "";
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
