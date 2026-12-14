/**
 * Motion kit, deliberately restrained: short entrances on scroll and nothing
 * that loops, tilts, drifts or counts. The older effects keep their names so
 * existing pages still render, but now draw plainly.
 *
 *   <FadeUp/>            short scroll-reveal
 *   <Stagger/>+<Item/>   short staggered reveals
 *   <AnimatedNumber/>    the number, static
 *   <TiltCard/>          a plain container
 *   <Marquee/>           slow loop, pauses on hover
 *   <MeshGradient/>      renders nothing
 *
 * Everything respects prefers-reduced-motion.
 */
import { motion as Motion, useReducedMotion } from "motion/react";

const EASE = [0.23, 1, 0.32, 1];

export function MeshGradient() {
  return null;
}

export function FadeUp({ children, className = "", delay = 0, once = true }) {
  const reduce = useReducedMotion();
  return (
    <Motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, amount: 0.2 }}
      transition={{ duration: 0.3, delay: Math.min(delay, 0.1), ease: EASE }}
    >
      {children}
    </Motion.div>
  );
}

export function Stagger({ children, className = "", gap = 0.04, delay = 0 }) {
  return (
    <Motion.div
      className={className}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.15 }}
      variants={{ hidden: {}, show: { transition: { staggerChildren: Math.min(gap, 0.05), delayChildren: Math.min(delay, 0.1) } } }}
    >
      {children}
    </Motion.div>
  );
}

export function Item({ children, className = "" }) {
  const reduce = useReducedMotion();
  return (
    <Motion.div
      className={className}
      variants={{
        hidden: reduce ? {} : { opacity: 0, y: 8 },
        show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: EASE } },
      }}
    >
      {children}
    </Motion.div>
  );
}

export function AnimatedNumber({ value, suffix = "", prefix = "", className = "" }) {
  return <span className={className}>{prefix}{Number(value ?? 0).toLocaleString()}{suffix}</span>;
}

export function TiltCard({ children, className = "" }) {
  return <div className={className}>{children}</div>;
}

/** A slow horizontal loop that pauses on hover; a static wrapping row when motion is reduced. */
export function Marquee({ children, className = "", duration = 60, reverse = false }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={`flex flex-wrap items-center justify-center gap-2 ${className}`}>{children}</div>;
  return (
    <div className={`marquee-mask overflow-hidden ${className}`}>
      <div
        className="animate-marquee flex w-max items-center gap-2 pr-2 hover:[animation-play-state:paused]"
        style={{ "--marquee-duration": `${duration}s`, animationDirection: reverse ? "reverse" : "normal" }}
      >
        {children}
        <div aria-hidden className="flex items-center gap-2">{children}</div>
      </div>
    </div>
  );
}
