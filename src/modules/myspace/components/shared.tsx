"use client";

import { useMemo, type ReactNode } from "react";
import { AlarmClock, CircleAlert, Lock, Repeat, X } from "lucide-react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useLiveList } from "@/platform/realtime/live";
import { REPEAT_LABEL } from "../constants";
import { parseWhen, type ParsedWhen } from "../parse";
import { describeWhen } from "../time";
import type { ActionResult } from "@/platform/http/result";

/** Undo window (DIRECTION-V3 R7, `--undo-ms`). */
export const UNDO_MS = 8000;

/** Keep My space live: another tab, the extension or a delivered reminder changed something. */
export function useMySpaceLive(employeeId: string) {
  useLiveList(`employee:${employeeId}`, { types: ["myspace.changed"] });
}

/** "{Noun} {past tense}" toast with Undo (DIRECTION-V3 §10). */
export function undoToast(message: string, undo: () => Promise<ActionResult<unknown>>, after?: () => void) {
  toast.success(message, {
    duration: UNDO_MS,
    action: {
      label: "Undo",
      onClick: async () => {
        const r = await undo();
        if (!r.ok) toast.error(r.error.message);
        after?.();
      },
    },
  });
}

export function FieldLabel({ htmlFor, children, note }: { htmlFor: string; children: ReactNode; note?: string }) {
  return (
    <Label htmlFor={htmlFor} className="text-ui text-ink">
      {children}
      {note && <span className="font-normal text-ink-muted"> · {note}</span>}
    </Label>
  );
}

export function FieldError({ id, messages }: { id: string; messages?: string[] }) {
  if (!messages?.length) return null;
  return (
    <p id={id} role="alert" className="inline-flex items-center gap-1.5 text-cell text-bad-ink">
      <CircleAlert aria-hidden className="size-4 shrink-0" />
      {messages[0]}
    </p>
  );
}

/** The privacy line: one sentence, a lock, never alarming. */
export function PrivateLine({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 text-cell text-ink-2", className)}>
      <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-a-teal" />
      <span>{children}</span>
    </p>
  );
}

/** Read the typed words for a time, in the person's zone. Recomputed only when the text changes. */
export function useParsedWhen(text: string, timeZone: string, enabled = true): ParsedWhen | null {
  return useMemo(() => (enabled && text.trim().length > 1 ? parseWhen(text, new Date(), timeZone) : null), [text, timeZone, enabled]);
}

/**
 * The confirmation chip (ME-05): what the words were read as ("Tomorrow, 3:00 PM · Every week").
 * The × keeps the words as typed and drops the time.
 */
export function WhenChip({ when, timeZone, onClear, prefix, className }: { when: ParsedWhen; timeZone: string; onClear?: () => void; prefix?: string; className?: string }) {
  const text = describeWhen(when.at, timeZone);
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full bg-a-teal-tile py-1 pr-1 pl-2.5 text-meta font-semibold text-ink", className)} data-slot="when-chip">
      {when.repeat === "none" ? <AlarmClock aria-hidden className="size-3.5 shrink-0 text-a-teal" /> : <Repeat aria-hidden className="size-3.5 shrink-0 text-a-teal" />}
      <span className="truncate">
        {prefix ? `${prefix} ` : ""}
        {text}
        {when.repeat !== "none" ? ` · ${REPEAT_LABEL[when.repeat]}` : ""}
      </span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="grid size-6 shrink-0 place-items-center rounded-full text-ink-2 outline-none fine:hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus coarse:size-8"
          aria-label={`Not a time: keep “${when.matched}” in the words`}
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </span>
  );
}
