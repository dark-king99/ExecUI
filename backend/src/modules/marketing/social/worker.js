/** Every half minute: scheduled posts that are due become ready, and their author is told. */
import { jobFailed } from "../../../lib/analytics.js";
import { releaseDuePosts } from "./social.service.js";

let timer = null;
let running = false;

export function startSocialWorker() {
  if (timer) return timer;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await releaseDuePosts(); } catch (e) { jobFailed("marketing_social")(e); } finally { running = false; }
  }, 30_000);
  timer.unref?.();
  return timer;
}

export function stopSocialWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}
