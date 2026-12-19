import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Sticky action bar (DIRECTION.md §5.12): the bottom of every editor and long form. Left = the
 * state sentence ("Draft saved 17:40 · Goes to Morgan Hale"), right = secondary then the one
 * primary (node) with its chord. Level 1 with a top hairline; sits above the phone bottom bar.
 */
export function StickyActionBar({ state, children, className }: { state?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div
      data-slot="action-bar"
      className={cn(
        "sticky bottom-[calc(var(--phonebar-h)+env(safe-area-inset-bottom))] z-20 -mx-4 mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-ground/92 px-4 py-3 backdrop-blur-[10px] md:bottom-0 md:-mx-8 md:px-8",
        className,
      )}
    >
      <div className="min-w-0 flex-1 truncate text-cell text-ink-muted" aria-live="polite">
        {state}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}
