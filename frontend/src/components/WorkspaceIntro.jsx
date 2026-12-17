import { useCallback, useEffect, useRef } from "react";

const START_LIMIT_MS = 8_000;  // slow connection: don't hold the workspace back
const PLAY_LIMIT_MS = 10_000;  // the film is 4.6 s; covers stalls part-way

/**
 * The full-screen logo film an enterprise's creator sees once, on first
 * entering the workspace. It can never block the way in: if it can't load, play
 * or finish, `onDone` is called anyway. `play` is false while it only buffers.
 */
export default function WorkspaceIntro({ play = true, onDone }) {
  const video = useRef(null);
  const finished = useRef(false);
  const done = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    onDone();
  }, [onDone]);

  useEffect(() => {
    if (!play) return undefined;
    const el = video.current;
    if (el.error) { done(); return undefined; }
    let timer = setTimeout(done, START_LIMIT_MS);
    const onPlaying = () => { clearTimeout(timer); timer = setTimeout(done, PLAY_LIMIT_MS); };
    el.addEventListener("playing", onPlaying, { once: true });
    // AbortError only means the element was re-mounted; anything else is a refusal.
    el.play().catch((e) => { if (e?.name !== "AbortError") done(); });
    return () => { clearTimeout(timer); el.removeEventListener("playing", onPlaying); };
  }, [play, done]);

  return (
    <div className="fixed inset-0 z-[100] bg-black" role="status" aria-label="Opening your workspace">
      <video
        ref={video}
        src="/ExecUI-logo-intro-black.mp4"
        className="h-full w-full object-contain"
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        onEnded={done}
        onError={() => { if (play) done(); }}
      />
    </div>
  );
}
