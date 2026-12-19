"use client";

import { useEffect, useRef, useState } from "react";

const COLOURS = ["bg-a-gold", "bg-a-blue", "bg-a-green", "bg-a-pink", "bg-a-sky", "bg-a-teal", "bg-a-lime", "bg-a-indigo"];
const PIECES = 26;

/**
 * "Leave approved" (DIRECTION-V3 §8 moment 6, D3/D4): one of the two celebrations in the product. Shown
 * to the requester only, once per request (remembered on this device), as 26 paper pieces in the area
 * colours for 0.9–1.4s. It never runs under prefers-reduced-motion, the in-app Reduce motion setting or
 * with "Show occasional celebrations" off. Decorative: the page's sentence carries the meaning, so the
 * pieces are hidden from assistive tech and never take pointer events. WAAPI, transform + opacity only.
 */
export function ApprovedCelebration({ requestId }: { requestId: string }) {
  const [run, setRun] = useState(false);
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const html = document.documentElement;
    const key = `kw-celebrated:leave:${requestId}`;
    let seen = false;
    try {
      seen = localStorage.getItem(key) === "1";
    } catch {}
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches || html.getAttribute("data-motion") === "reduce";
    if (seen || reduce || html.getAttribute("data-celebrate") === "off") return;
    try {
      localStorage.setItem(key, "1");
    } catch {}
    // Start on the next frame so the page is painted first (the moment follows the content, never hides it).
    const raf = requestAnimationFrame(() => setRun(true));
    return () => cancelAnimationFrame(raf);
  }, [requestId]);

  useEffect(() => {
    if (!run || !layer.current) return;
    const pieces = [...layer.current.children] as HTMLElement[];
    const animations = pieces.map((el, i) => {
      const dx = (Math.random() - 0.5) * 520;
      const rise = 160 + Math.random() * 220;
      const fall = 260 + Math.random() * 260;
      const spin = (Math.random() - 0.5) * 720;
      const duration = 900 + Math.random() * 500;
      return el.animate(
        [
          { transform: "translate(0, 0) rotate(0deg) scale(0.9)", opacity: 1 },
          { transform: `translate(${dx * 0.6}px, ${-rise}px) rotate(${spin * 0.5}deg) scale(1)`, opacity: 1, offset: 0.4 },
          { transform: `translate(${dx}px, ${fall - rise}px) rotate(${spin}deg) scale(0.95)`, opacity: 0 },
        ],
        { duration, delay: i * 8, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" },
      );
    });
    const done = setTimeout(() => setRun(false), 1600);
    return () => {
      clearTimeout(done);
      animations.forEach((a) => a.cancel());
    };
  }, [run]);

  if (!run) return null;
  return (
    <div ref={layer} aria-hidden className="pointer-events-none fixed top-[38%] left-1/2 z-50">
      {Array.from({ length: PIECES }, (_, i) => (
        <span key={i} className={`absolute block h-3 w-2 rounded-[2px] ${COLOURS[i % COLOURS.length]}`} style={{ transform: "scale(0.9)" }} />
      ))}
    </div>
  );
}
