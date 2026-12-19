import { prefersReducedMotion } from "./tokens";

/**
 * Frame-rate-independent damped spring (critically damped by default: it settles, it never
 * bounces). Returns a handle whose `retarget` moves the goal mid-flight without a jump and
 * whose `cancel` stops it; `onFrame` receives the current value every animation frame.
 */
export function animateSpring({
  from,
  to,
  stiffness = 170,
  damping = 26,
  onFrame,
  onDone,
}: {
  from: number;
  to: number;
  stiffness?: number;
  damping?: number;
  onFrame: (value: number) => void;
  onDone?: () => void;
}): { cancel: () => void; retarget: (to: number) => void } {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
    onFrame(to);
    onDone?.();
    return { cancel() {}, retarget(next) { onFrame(next); } };
  }
  let x = from;
  let v = 0;
  let goal = to;
  let last = performance.now();
  let raf = 0;
  const step = (now: number) => {
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    const a = -stiffness * (x - goal) - damping * v;
    v += a * dt;
    x += v * dt;
    if (Math.abs(x - goal) < 0.01 && Math.abs(v) < 0.01) {
      x = goal;
      onFrame(x);
      onDone?.();
      return;
    }
    onFrame(x);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return {
    cancel() {
      cancelAnimationFrame(raf);
    },
    retarget(next) {
      goal = next;
    },
  };
}

