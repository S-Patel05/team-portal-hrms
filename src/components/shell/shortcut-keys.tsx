"use client";

import { Fragment } from "react";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { pressCaps, spokenBinding, type Binding } from "@/platform/shortcuts/keys";
import { usePlatform, useShortcutBindings } from "@/platform/shortcuts/context";

/**
 * Keycaps for one or more bindings, for the current platform (KEY-04): ⌘ K on a Mac, Ctrl K on
 * Windows; sequences read "G then T" (the word "then", never a bare space); alternatives are
 * joined by "or". Screen readers get the spoken form ("Command K", "G then T").
 */
export function ShortcutKeys({ bindings, max = 2, className, capClassName }: { bindings: Binding[]; max?: number; className?: string; capClassName?: string }) {
  const platform = usePlatform();
  const shown = bindings.slice(0, max);
  if (shown.length === 0) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1 text-2xs text-ink-muted", className)}>
      <span className="sr-only">{shown.map((b) => spokenBinding(b, platform)).join(", or ")}</span>
      {shown.map((b, bi) => (
        <Fragment key={bi}>
          {bi > 0 && (
            <span aria-hidden className="px-0.5">
              or
            </span>
          )}
          {b.map((p, pi) => (
            <Fragment key={pi}>
              {pi > 0 && (
                <span aria-hidden className="px-0.5">
                  then
                </span>
              )}
              {pressCaps(p, platform).map((cap, ci) => (
                <Kbd key={ci} aria-hidden className={capClassName}>
                  {cap}
                </Kbd>
              ))}
            </Fragment>
          ))}
        </Fragment>
      ))}
    </span>
  );
}

/**
 * The keycaps for a registry action, as a hint (hidden when the person turned hints off, and on
 * touch-only devices via `fine:`). Renders nothing when the action has no shortcut.
 */
export function ShortcutHint({ id, className }: { id: string; className?: string }) {
  const bindings = useShortcutBindings(id, { forHints: true });
  if (bindings.length === 0) return null;
  return <ShortcutKeys bindings={bindings} max={1} className={cn("hidden fine:inline-flex", className)} />;
}
