"use client";

import { Search } from "lucide-react";
import { useAriaKeyShortcuts } from "@/platform/shortcuts/context";
import { cn } from "@/lib/utils";
import { usePalette } from "./palette-context";
import { ShortcutHint } from "./shortcut-keys";

/** Warm the palette chunk before the first open (src/components/shell/lazy-command-palette.tsx). */
const preload = () => void import("./command-palette");

/**
 * The visible search field in the top bar (DIRECTION-V3 §9 Command palette): it reads like a search box
 * ("Search people, pages and requests…") so nobody has to know a shortcut, and opens the palette.
 * ⌘K / Ctrl+K (or the person's own key, KEY-04) and "/" also open it; the keys show only on keyboard devices.
 * `compact` is the phone app bar's search button (icon only, 44px, named "Search").
 */
export function PaletteTrigger({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { setOpen } = usePalette();
  const aria = useAriaKeyShortcuts("general.palette");
  if (compact) {
    return (
      <button
        data-tour="shell.search"
        type="button"
        onClick={() => setOpen(true)}
        onPointerEnter={preload}
        onFocus={preload}
        aria-label="Search"
        aria-keyshortcuts={aria}
        className={cn("kw-control grid size-11 place-items-center rounded-[var(--r-control)] text-ink-2 transition-colors duration-(--dur-hover) fine:hover:bg-raised fine:hover:text-ink", className)}
      >
        <Search className="size-[1.375rem]" aria-hidden />
      </button>
    );
  }
  return (
    <button
      type="button"
      data-tour="shell.search"
      onClick={() => setOpen(true)}
      onPointerEnter={preload}
      onFocus={preload}
      aria-keyshortcuts={aria}
      className={cn(
        "kw-control flex h-10 w-full min-w-48 max-w-[27.5rem] items-center gap-2.5 rounded-[var(--r-control)] border border-line bg-surface pr-2 pl-3.5 text-ui font-normal text-ink-3 shadow-1 transition-[border-color,background-color] duration-(--dur-hover) ease-out fine:hover:border-line-strong",
        className,
      )}
    >
      <Search className="size-[1.125rem] shrink-0 text-ink-2" aria-hidden />
      {/* The visible text starts the accessible name (WCAG 2.5.3 Label in Name). */}
      <span className="flex-1 truncate text-left">
        Search people, pages and requests…<span className="sr-only"> (command bar)</span>
      </span>
      <span className="hidden shrink-0 items-center fine:inline-flex" aria-hidden>
        <ShortcutHint id="general.palette" />
      </span>
    </button>
  );
}
