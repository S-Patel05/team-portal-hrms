/**
 * the portal motion system (DIRECTION.md §9): deliberate, weighted, never bouncy.
 *
 * One settle per page load, then transitions only. Everything here is CSS-first; the JS in this
 * module exists for the few things CSS cannot do alone: a number that ticks to its value, a
 * damped spring for interruptible JS-driven movement, and a View Transitions wrapper for the
 * theme switch. No animation library is installed on purpose: the contract's vocabulary is
 * eleven tokens and four curves, all declared once in `src/app/globals.css`.
 *
 *   <Settle index={2}>…</Settle>          // joins the page's settle, 45ms stagger in reading order
 *   const n = useNumberTicker(1240);      // 0 → 1240 once, interruptible, final value under reduced motion
 *   animateSpring({ from, to, onFrame })  // returns cancel(); re-targetable mid-flight
 *   withViewTransition(() => setTheme())  // 200ms crossfade where supported, plain call elsewhere
 */

export { EASE, DURATION, staggerDelay, prefersReducedMotion } from "./tokens";
import { prefersReducedMotion } from "./tokens";
export { animateSpring } from "./spring";

/**
 * Run a DOM change inside a View Transition when the browser offers one (the theme switch uses
 * this for its 200ms crossfade); otherwise just run it. Never used for route changes or ⌘K.
 */
export function withViewTransition(update: () => void): void {
  const doc = typeof document !== "undefined" ? (document as Document & { startViewTransition?: (cb: () => void) => unknown }) : null;
  if (!doc || typeof doc.startViewTransition !== "function" || prefersReducedMotion()) {
    update();
    return;
  }
  doc.startViewTransition(update);
}

export { Settle, SettleGroup } from "./settle";
export { useNumberTicker, NumberTicker } from "./number-ticker";
export { useReducedMotion } from "./use-reduced-motion";
