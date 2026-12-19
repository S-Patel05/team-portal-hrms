"use client";

import { useEffect, useRef } from "react";

/**
 * The two earned celebrations (DIRECTION-V3 §8 moment 6, V3-DECISIONS D3/D4): Inbox cleared and leave
 * approved (shown to the person who asked). 26 paper pieces in the area colours, once, 0.9–1.4 s.
 * Nothing else in the portal celebrates.
 *
 * Never runs when the person turned "Show occasional celebrations" off (`data-celebrate="off"`), under
 * the in-app Reduce motion switch (`data-motion="reduce"`) or the OS setting; the `[data-celebration]`
 * CSS hides the layer in those cases too, so it fails closed. `onceKey` remembers in this browser that
 * the moment was celebrated, so a reload never repeats it. Purely decorative: `aria-hidden`, no focus,
 * pointer-events off; the words beside it carry the meaning.
 */
const HUES = ["--a-gold", "--a-blue", "--a-green", "--a-pink", "--a-sky", "--a-indigo", "--a-teal", "--a-lime"];
const PIECES = 26;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

export function celebrationsAllowed(): boolean {
  if (typeof window === "undefined") return false;
  const html = document.documentElement;
  if (html.getAttribute("data-celebrate") === "off" || html.getAttribute("data-motion") === "reduce") return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function alreadyCelebrated(key: string): boolean {
  try {
    return window.localStorage.getItem(`kw-celebrated:${key}`) !== null;
  } catch {
    return true; // no storage: never risk celebrating on every visit
  }
}

function remember(key: string) {
  try {
    window.localStorage.setItem(`kw-celebrated:${key}`, String(Date.now()));
  } catch {
    // ignore
  }
}

export function Celebration({ onceKey, active = true }: { onceKey: string; active?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = ref.current;
    if (!active || !layer || alreadyCelebrated(onceKey)) return;
    if (!celebrationsAllowed()) {
      remember(onceKey);
      return;
    }

    const style = getComputedStyle(document.documentElement);
    const animations: Animation[] = [];
    for (let i = 0; i < PIECES; i++) {
      const piece = document.createElement("span");
      const w = 6 + Math.random() * 5;
      const h = w * (0.45 + Math.random() * 0.5);
      piece.style.cssText = `position:absolute;left:50%;top:38%;width:${w}px;height:${h}px;border-radius:2px;background:${style.getPropertyValue(HUES[i % HUES.length]!).trim() || "currentColor"};will-change:transform,opacity;`;
      layer.appendChild(piece);
      // A burst up and out, then a fall with drift and spin: transform and opacity only.
      const angle = (Math.PI * (i / PIECES)) + Math.PI; // upper half circle
      const reach = 90 + Math.random() * 120;
      const dx = Math.cos(angle) * reach * 1.6;
      const dy = Math.sin(angle) * reach;
      const fall = 140 + Math.random() * 120;
      const spin = (Math.random() > 0.5 ? 1 : -1) * (240 + Math.random() * 360);
      const duration = 900 + Math.random() * 500; // 0.9–1.4 s
      animations.push(
        piece.animate(
          [
            { transform: "translate(-50%, 0) rotate(0deg) scale(0.9)", opacity: 1 },
            { transform: `translate(calc(-50% + ${dx * 0.85}px), ${dy}px) rotate(${spin * 0.5}deg) scale(1)`, opacity: 1, offset: 0.35 },
            { transform: `translate(calc(-50% + ${dx}px), ${dy + fall}px) rotate(${spin}deg) scale(0.95)`, opacity: 0 },
          ],
          { duration, easing: EASE_OUT, fill: "forwards", delay: Math.random() * 60 },
        ),
      );
    }
    // Remembered once it has played (a cancelled run, e.g. React's dev double effect, plays again).
    let cancelled = false;
    void Promise.all(animations.map((a) => a.finished))
      .then(() => {
        if (!cancelled) remember(onceKey);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) layer.replaceChildren();
      });
    return () => {
      cancelled = true;
      for (const a of animations) a.cancel();
      layer.replaceChildren();
    };
  }, [active, onceKey]);

  return <div ref={ref} data-celebration aria-hidden className="pointer-events-none absolute inset-0 z-10 overflow-visible" />;
}
