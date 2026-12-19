import { Ban, Circle, CircleCheck, CircleDot, Flag, type LucideIcon } from "lucide-react";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { TaskSquare } from "@/components/shell/glyphs";
import { cn } from "@/lib/utils";
import type { ActionItemPriority, ActionItemStatus } from "../schema-constants";
import { daysOverdue, PRIORITY_LABELS, STATUS_LABELS } from "../shared";

/**
 * Task marks (DIRECTION-V2 §2.4): every state is a colour-coded pill with an icon AND a word.
 * To do = grey, In progress = blue, Blocked = red, Done = green. Priority is a small tag
 * (Urgent red, High amber, Medium grey, Low outline); due dates turn amber today and red when late.
 */
export const STATUS_TONE: Record<ActionItemStatus, StatusTone> = {
  todo: "neutral",
  in_progress: "info",
  blocked: "danger",
  done: "success",
};

export const STATUS_ICON: Record<ActionItemStatus, LucideIcon> = {
  todo: Circle,
  in_progress: CircleDot,
  blocked: Ban,
  done: CircleCheck,
};

/** Text colour per state, for icons that sit outside a pill (segmented control, filter chips). */
export const STATUS_TEXT: Record<ActionItemStatus, string> = {
  todo: "text-neutral-text",
  in_progress: "text-info-ink",
  blocked: "text-bad",
  done: "text-ok",
};

/** The compact square beside a title in dense lists (kept for the tick-to-complete affordance). */
export function StatusGlyph({ status, className, label }: { status: ActionItemStatus; className?: string; label?: string }) {
  return <TaskSquare state={status} className={className} label={label} />;
}

/** The coloured state icon alone (filters, segmented control). */
export function StatusIcon({ status, className }: { status: ActionItemStatus; className?: string }) {
  const Icon = STATUS_ICON[status];
  return <Icon aria-hidden className={cn("size-4 shrink-0", STATUS_TEXT[status], className)} />;
}

/** The state as a badge: icon + word on its tint. */
export function StatusWord({ status, className, size }: { status: ActionItemStatus; className?: string; size?: "default" | "sm" }) {
  const Icon = STATUS_ICON[status];
  return (
    <StatusBadge tone={STATUS_TONE[status]} dot={false} size={size} className={className}>
      <Icon aria-hidden />
      {STATUS_LABELS[status]}
    </StatusBadge>
  );
}

const PRIORITY_CLS: Record<ActionItemPriority, string> = {
  urgent: "bg-bad-soft text-bad border-transparent",
  high: "bg-warn-soft text-warn border-transparent",
  medium: "bg-neutral-soft text-neutral-text border-transparent",
  low: "bg-slab text-ink-muted border-line-strong",
};

/** Priority as a small tag with a flag; colour follows urgency, the word always says it. */
export function PriorityMark({ priority, compact, className }: { priority: ActionItemPriority; compact?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[1.375rem] w-fit shrink-0 items-center gap-1 rounded-[6px] border px-2 text-2xs font-medium whitespace-nowrap",
        PRIORITY_CLS[priority],
        className,
      )}
      title={`${PRIORITY_LABELS[priority]} priority`}
    >
      <Flag aria-hidden className="size-3" />
      <span className={cn(compact && "sr-only")}>{PRIORITY_LABELS[priority]}</span>
      <span className="sr-only"> priority</span>
    </span>
  );
}

function fmt(date: string, withYear = false) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/** Due date relative to the viewer's "today" (ISO). Overdue is a red pill, due today an amber one. */
export function DueText({ dueDate, status, today, className }: { dueDate: string | null; status: ActionItemStatus; today: string; className?: string }) {
  if (!dueDate) return <span className={cn("text-cell text-ink-muted", className)}>No due date</span>;
  const late = status !== "done" ? daysOverdue(dueDate, today) : 0;
  const sameYear = dueDate.slice(0, 4) === today.slice(0, 4);
  if (late > 0) {
    return (
      <span className={cn("inline-flex", className)}>
        <StatusBadge tone="danger" size="sm">
          {late === 1 ? "1 day overdue" : `${late} days overdue`}
          <span className="sr-only">, was due {fmt(dueDate, !sameYear)}</span>
        </StatusBadge>
      </span>
    );
  }
  if (dueDate === today && status !== "done") {
    return (
      <span className={cn("inline-flex", className)}>
        <StatusBadge tone="warning" size="sm">
          Due today
        </StatusBadge>
      </span>
    );
  }
  return <span className={cn("tabular text-cell whitespace-nowrap text-ink-muted", className)}>Due {fmt(dueDate, !sameYear)}</span>;
}

export function statusLabel(s: ActionItemStatus) {
  return STATUS_LABELS[s];
}
