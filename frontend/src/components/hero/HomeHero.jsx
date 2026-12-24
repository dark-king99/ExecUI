import { useCallback, useEffect, useRef, useState } from "react";
import { motion as Motion, useReducedMotion } from "motion/react";
import { Pause, Play } from "lucide-react";
import presenter from "../../assets/hero/presenter.webp";
import announcer from "../../assets/hero/announcer.webp";
import photographer from "../../assets/hero/photographer.webp";

/**
 * Home hero: the headline stays put while three live 3D scenes take turns
 * behind it. The scenes react to the cursor, to scrolling and to the tabs.
 * They hold still when the visitor prefers reduced motion, and the pause
 * button stops the rotation for everyone else.
 */
const SCENE_SECONDS = 4;

const SCENES = [
  { suite: "crm", tab: "CRM", title: "Learn, Captivate, and\u00a0Convert",
    text: "Capture leads, convert them into a live pipeline, and forecast with confidence.",
    link: "Explore CRM", ground: "#d3e6ed", ink: "#02131d", rail: "rgba(2,19,29,0.2)" },
  { suite: "network", tab: "Network management", title: "Manage your infrastructure efficiently",
    text: "Devices, servers, alerts and incidents on one floor plan, for the teams that run them.",
    link: "Explore network operations", ground: "#02131d", ink: "#ffffff", rail: "rgba(255,255,255,0.28)" },
  { suite: "marketing", tab: "Marketing automation", title: "Single Source, Creative Marketing",
    text: "Email journeys, audiences and campaign reporting, all fed from the same customer record.",
    link: "Explore marketing", ground: "#0e688a", ink: "#ffffff", rail: "rgba(255,255,255,0.32)" },
];

const RING_LABELS = [
  { text: "Learn", className: "bg-white text-[#02131d]" },
  { text: "Captivate", className: "bg-[#0e688a] text-white" },
  { text: "Convert", className: "bg-[#f2b01e] text-[#02131d]" },
];

const HEADLINE = [
  { words: ["The", "operating", "system"], className: "font-bold" },
  { words: ["for", "your", "entire", "enterprise."], className: "font-normal" },
];

function Headline() {
  const reduce = useReducedMotion();
  const words = HEADLINE.flatMap((l) => l.words.map((word) => ({ word, className: l.className })));
  return (
    <h1
      className="font-display mt-2 max-w-[15.5em] text-[clamp(25px,2.9vw,42px)] leading-[1.2] md:mt-6"
      aria-label={words.map((w) => w.word).join(" ")}
    >
      {words.map(({ word, className }, i) => (
        <Motion.span
          key={word}
          aria-hidden="true"
          className={`inline-block ${className}`}
          initial={reduce ? false : { opacity: 0, y: "0.45em" }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1 + i * 0.07, ease: [0.23, 1, 0.32, 1] }}
        >
          {word}{i < words.length - 1 ? "\u00a0" : ""}
        </Motion.span>
      ))}
    </h1>
  );
}

/** `onScene(isDark)` tells the page which ink its header needs over the hero. */
export default function HomeHero({ onScene, onExplore }) {
  const reduce = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const hero = useRef(null);
  const canvas = useRef(null);
  const bars = useRef([]);
  const labels = useRef([]);
  const scenes = useRef(null);
  const elapsed = useRef(0);
  const live = useRef({ index: 0, reduce: false, stopped: false });

  const go = useCallback((i) => { elapsed.current = 0; setIndex(i); }, []);

  const paintBars = useCallback(() => {
    const { index: on, stopped } = live.current;
    const k = stopped ? 1 : Math.min(1, elapsed.current / SCENE_SECONDS);
    bars.current.forEach((b, i) => { if (b) b.style.transform = `scaleX(${i === on ? k : 0})`; });
  }, []);

  const tick = useCallback((dt) => {
    if (live.current.stopped) return;
    elapsed.current += dt;
    if (elapsed.current >= SCENE_SECONDS) go((live.current.index + 1) % SCENES.length);
    else paintBars();
  }, [go, paintBars]);

  useEffect(() => {
    live.current = { index, reduce: !!reduce, stopped: paused || !!reduce };
    scenes.current?.show(index);
    scenes.current?.poke();
    paintBars();
  }, [index, paused, reduce, paintBars]);

  useEffect(() => { onScene?.(index !== 0); }, [index, onScene]);

  useEffect(() => {
    const section = hero.current;
    const view = canvas.current;
    let gone = false;
    let fallback;
    const cleanup = [];
    const on = (target, event, fn, opts) => {
      target.addEventListener(event, fn, opts);
      cleanup.push(() => target.removeEventListener(event, fn, opts));
    };

    const placeLabels = (points, alpha) => {
      if (!points) return;
      const w = view.clientWidth, h = view.clientHeight;
      labels.current.forEach((n, i) => {
        if (!n) return;
        n.style.opacity = w < 900 ? 0 : alpha;
        n.style.transform = `translate(${((points[i].x + 1) / 2) * w}px, ${((1 - points[i].y) / 2) * h}px) translate(-50%, -50%)`;
      });
    };

    import("./heroScenes").then(({ createHeroScenes }) => {
      if (gone) return;
      const fx = createHeroScenes(view, {
        start: live.current.index,
        portraits: { presenter, announcer, photographer },
        still: () => live.current.reduce,
        onLabels: placeLabels,
        onFrame: tick,
      });
      scenes.current = fx;
      cleanup.push(() => { fx.destroy(); scenes.current = null; });

      on(section, "pointermove", (e) => {
        const b = view.getBoundingClientRect();
        fx.pointer(((e.clientX - b.left) / b.width) * 2 - 1, ((e.clientY - b.top) / b.height) * 2 - 1);
      });
      on(section, "pointerleave", () => fx.leave());
      let previous = window.scrollY;
      on(window, "scroll", () => {
        const b = section.getBoundingClientRect();
        fx.scroll(-b.top / b.height);
        fx.kick((window.scrollY - previous) / 260);
        previous = window.scrollY;
      }, { passive: true });

      const size = new ResizeObserver(() => fx.resize());
      size.observe(view.parentElement);
      const seen = new IntersectionObserver(([entry]) => fx.visible(entry.isIntersecting));
      seen.observe(section);
      cleanup.push(() => { size.disconnect(); seen.disconnect(); });
    }).catch(() => {
      // No WebGL (or the download failed): the headlines still take turns.
      if (!gone) fallback = setInterval(() => tick(0.1), 100);
    });

    return () => { gone = true; clearInterval(fallback); cleanup.forEach((f) => f()); };
  }, [tick]);

  const scene = SCENES[index];

  return (
    <section
      ref={hero}
      aria-label="What ExecUI does"
      className="relative flex h-[clamp(780px,60vw,900px)] flex-col transition-colors duration-700 motion-reduce:transition-none"
      style={{ backgroundColor: scene.ground, color: scene.ink }}
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 block h-full w-full" />
        {RING_LABELS.map((l, i) => (
          <div
            key={l.text}
            ref={(n) => { labels.current[i] = n; }}
            aria-hidden="true"
            className={`pointer-events-none absolute left-0 top-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-semibold opacity-0 ${l.className}`}
          >
            {l.text}
          </div>
        ))}

        <div className="pointer-events-none relative mx-auto flex h-full max-w-[1440px] flex-col justify-between px-5 pb-5 pt-[84px] md:px-[clamp(24px,4.4vw,64px)] md:pb-10">
          <Headline />
          <div className="grid max-w-[620px]">
            {SCENES.map((s, i) => (
              <div
                key={s.suite}
                inert={i !== index}
                className={`col-start-1 row-start-1 flex flex-col items-start gap-4 self-end transition-[opacity,transform,visibility] duration-500 ease-out motion-reduce:transition-none ${
                  i === index ? "pointer-events-auto visible opacity-100" : "invisible translate-y-9 opacity-0"
                }`}
              >
                <h2 className="max-w-[8.6em] text-balance text-[clamp(38px,4.9vw,72px)] font-bold leading-none tracking-[-0.04em]">{s.title}</h2>
                <p className="max-w-[440px] text-[15px] font-medium leading-normal md:text-lg">{s.text}</p>
                <button
                  type="button"
                  onClick={() => onExplore?.(s.suite)}
                  className="min-h-11 text-base font-semibold underline decoration-2 underline-offset-[6px]"
                >
                  {s.link}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[1440px] items-start gap-3 px-5 md:gap-6 md:px-[clamp(24px,4.4vw,64px)]">
        {SCENES.map((s, i) => (
          <button
            key={s.suite}
            type="button"
            aria-pressed={i === index}
            onClick={() => go(i)}
            className="flex min-h-16 min-w-0 flex-1 flex-col justify-between gap-3 pb-3.5 text-left text-[13px] font-semibold md:text-base"
          >
            <span aria-hidden="true" className="block h-[3px] w-full overflow-hidden" style={{ backgroundColor: scene.rail }}>
              <span ref={(n) => { bars.current[i] = n; }} className="block h-full w-full origin-left bg-current" style={{ transform: "scaleX(0)" }} />
            </span>
            {s.tab}
          </button>
        ))}
        {!reduce && (
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? "Play the scenes" : "Pause the scenes"}
            className="mt-2.5 grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 border-current"
          >
            {paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
          </button>
        )}
      </div>
    </section>
  );
}
