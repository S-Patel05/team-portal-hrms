/** Motion tokens (DIRECTION.md §9), mirrored from globals.css for JS-driven cases. */
export const EASE = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  inOut: "cubic-bezier(0.77, 0, 0.175, 1)",
  settle: "cubic-bezier(0.22, 1, 0.36, 1)",
  drawer: "cubic-bezier(0.32, 0.72, 0, 1)",
} as const;

export const DURATION = {
  press: 120,
  ui: 200,
  pop: 160,
  lift: 240,
  drawer: 320,
  settle: 420,
  settleSheet: 560,
  dialog: 200,
  draw: 640,
  stagger: 45,
  /** Objects per page that join the stagger; later ones settle together (§9). */
  staggerCap: 8,
} as const;

/** Stagger delay for the n-th object in reading order, capped so a long page does not wait. */
export function staggerDelay(index: number): number {
  return Math.min(index, DURATION.staggerCap - 1) * DURATION.stagger;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
