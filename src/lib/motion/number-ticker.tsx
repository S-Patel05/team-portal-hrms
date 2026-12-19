"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { prefersReducedMotion } from "./tokens";
import { animateSpring } from "./spring";

/**
 * A figure that ticks to its value once, in the settle (§9 "list/stat reveals"). Interruptible:
 * a new value re-targets the running spring instead of restarting from zero. Under reduced
 * motion the final value is shown at once. The accessible text is always the final value.
 */
export function useNumberTicker(value: number, { from, enabled = true }: { from?: number; enabled?: boolean } = {}): number {
  const [shown, setShown] = useState(() => (enabled && !prefersReducedMotion() ? (from ?? 0) : value));
  const handle = useRef<ReturnType<typeof animateSpring> | null>(null);
  const current = useRef(shown);
  useEffect(() => {
    if (!enabled || prefersReducedMotion()) {
      // Final value at once; the spring is the external system that calls setState otherwise.
      current.current = value;
      const id = requestAnimationFrame(() => setShown(value));
      return () => cancelAnimationFrame(id);
    }
    if (handle.current) {
      handle.current.retarget(value);
      return;
    }
    handle.current = animateSpring({
      from: current.current,
      to: value,
      stiffness: 120,
      damping: 22,
      onFrame: (v) => {
        current.current = v;
        setShown(v);
      },
      onDone: () => {
        handle.current = null;
      },
    });
    return () => {
      handle.current?.cancel();
      handle.current = null;
    };
  }, [value, enabled]);
  return shown;
}

export function NumberTicker({
  value,
  format = (n) => Math.round(n).toLocaleString("en-US"),
  className,
  ...rest
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
} & Omit<React.ComponentProps<"span">, "children">) {
  const shown = useNumberTicker(value);
  return (
    <span className={cn("tabular", className)} aria-label={format(value)} {...rest}>
      <span aria-hidden>{format(shown)}</span>
    </span>
  );
}
