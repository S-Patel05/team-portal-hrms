"use client";

import { useEffect, useRef } from "react";

/** Area colours (DIRECTION-V3 §4.6) for the paper pieces. */
const HUES = ["var(--a-gold)", "var(--a-blue)", "var(--a-green)", "var(--a-pink)", "var(--a-teal)", "var(--a-indigo)", "var(--a-lime)"];
const PIECES = 26;

/** Once per person per day, per moment (the contract allows exactly two moments in the app). */
export function claimCelebration(moment: "inbox-cleared" | "leave-approved", day: string): boolean {
  try {
    const key = `kw-celebrated:${moment}`;
    if (window.localStorage.getItem(key) === day) return false;
    window.localStorage.setItem(key, day);
  } catch {
    // Storage blocked: still celebrate this once.
  }
  return true;
}

function reduced(): boolean {
  const html = document.documentElement;
  return html.dataset.motion === "reduce" || html.dataset.celebrate === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Celebration (DIRECTION-V3 §8 moment 6, V3-DECISIONS D3/D4): 26 paper pieces in area colours, once,
 * 0.9–1.4 s, falling from the top of `anchor`'s box. It never runs under Reduce motion (OS or in-app)
 * or with "Show occasional celebrations" off; the CSS `[data-celebration]` rule hides it as well.
 * Decorative only: the headline beside it carries the meaning.
 */
export function Celebration({ run }: { run: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!run || !box || reduced()) return;
    const pieces: HTMLSpanElement[] = [];
    for (let i = 0; i < PIECES; i++) {
      const p = document.createElement("span");
      const w = 6 + (i % 3) * 2;
      Object.assign(p.style, {
        position: "absolute",
        left: `${8 + ((i * 37) % 84)}%`,
        top: "-8px",
        width: `${w}px`,
        height: `${w * 1.6}px`,
        borderRadius: "2px",
        background: HUES[i % HUES.length],
        opacity: "0",
      });
      box.appendChild(p);
      pieces.push(p);
      const dx = ((i * 53) % 120) - 60;
      const fall = 140 + ((i * 29) % 120);
      const spin = ((i * 97) % 540) - 270;
      p.animate(
        [
          { transform: "translate(0, 0) rotate(0deg)", opacity: 1 },
          { transform: `translate(${dx * 0.6}px, ${fall * 0.55}px) rotate(${spin * 0.6}deg)`, opacity: 1, offset: 0.6 },
          { transform: `translate(${dx}px, ${fall}px) rotate(${spin}deg)`, opacity: 0 },
        ],
        { duration: 900 + ((i * 41) % 500), delay: (i % 6) * 30, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" },
      );
    }
    const t = setTimeout(() => pieces.forEach((p) => p.remove()), 1800);
    return () => {
      clearTimeout(t);
      pieces.forEach((p) => p.remove());
    };
  }, [run]);
  return <div ref={ref} data-celebration aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-64 overflow-hidden" />;
}
