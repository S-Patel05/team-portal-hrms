"use client";

import { Check, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useShortcutBindings, useShortcutsOptional } from "@/platform/shortcuts/context";
import { formatBinding } from "@/platform/shortcuts/keys";
import type { ActionItemStatus } from "../schema-constants";
import { StatusGlyph } from "./item-meta";

/**
 * The checkbox at the start of an action-item row. Its tooltip names what a click WILL DO (not the
 * current state, which the row already shows): "Mark as done" or "Mark as not done", with the list
 * shortcut on keyboard devices. Hovering an open item previews the tick so the result is obvious.
 * When the person can't change the item, the tooltip says why and the click does nothing.
 */
export function DoneToggle({
  status,
  title,
  canWork,
  pending,
  onToggle,
  className,
}: {
  status: ActionItemStatus;
  title: string;
  canWork: boolean;
  pending?: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const done = status === "done";
  const disabled = !canWork || !!pending;
  const ctx = useShortcutsOptional();
  const bindings = useShortcutBindings("list.toggle-done", { forHints: true });
  const keys = ctx && bindings.length ? formatBinding(bindings[0], ctx.platform) : null;

  const tip = !canWork
    ? "Only the person working on this, or their lead, can change it"
    : pending
      ? "Saving…"
      : done
        ? "Mark as not done"
        : "Mark as done";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-disabled={disabled || undefined}
          onClick={() => !disabled && onToggle()}
          aria-label={done ? `Mark “${title}” as not done` : `Mark “${title}” as done`}
          aria-pressed={done}
          className={cn(
            "group/done kw-press relative -ml-2 grid size-9 shrink-0 place-items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-45 md:mt-0 md:size-7 coarse:size-11",
            className,
          )}
        >
          <StatusGlyph status={status} />
          {/* Hover preview of the result: a tick on open items, an undo arrow on done ones. */}
          {!disabled && (
            <span aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition-opacity duration-150 fine:group-hover/done:opacity-100 group-focus-visible/done:opacity-100">
              {done ? (
                <Undo2 className="size-3.5 rounded-[3px] bg-overlay text-ink-2" strokeWidth={2.5} />
              ) : (
                <Check className="size-3.5 text-ok" strokeWidth={3} />
              )}
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">
        {tip}
        {canWork && !pending && keys && <Kbd>{keys}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
