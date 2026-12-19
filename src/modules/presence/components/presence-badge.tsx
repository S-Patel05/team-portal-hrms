import { BellOff, CircleCheck, CircleMinus, Clock3, Coffee, Moon, Plane, Users, type LucideIcon } from "lucide-react";
import { PresenceGlyph } from "@/components/shell/glyphs";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { STATUS_META, type PresenceStatusValue } from "../statuses";

/**
 * Presence visuals (server- or client-renderable, no hooks). DIRECTION-V2 §2.4: a coloured pill
 * with an icon AND the word. Available = green, meeting / focus = blue, breaks = amber,
 * off / not clocked in = grey, on leave = blue. Owner: ATTENDANCE.
 */
const TONE: Record<PresenceStatusValue, StatusTone> = {
  available: "success",
  in_meeting: "info",
  focus: "info",
  away: "warning",
  on_break: "warning",
  lunch: "warning",
  prayer: "warning",
  off: "muted",
  offline: "muted",
  on_leave: "info",
};

const ICON: Record<PresenceStatusValue, LucideIcon> = {
  available: CircleCheck,
  in_meeting: Users,
  focus: BellOff,
  away: Clock3,
  on_break: Coffee,
  lunch: Coffee,
  prayer: Clock3,
  off: Moon,
  offline: CircleMinus,
  on_leave: Plane,
};

export function presenceTone(status: PresenceStatusValue): StatusTone {
  return TONE[status];
}

export function PresenceStatusDot({ status, message }: { status: PresenceStatusValue; message?: string | null }) {
  const meta = STATUS_META[status];
  return <PresenceGlyph status={status} size={10} label={message ? `${meta.label}: ${message}` : meta.label} />;
}

/** The presence word as a pill; `short` uses the compact word (lists), the default the full label. */
export function PresencePill({ status, short, size, className }: { status: PresenceStatusValue; short?: boolean; size?: "default" | "sm"; className?: string }) {
  const meta = STATUS_META[status];
  const Icon = ICON[status];
  return (
    <StatusBadge tone={TONE[status]} dot={false} size={size} className={className}>
      <Icon aria-hidden />
      {short ? meta.short : meta.label}
    </StatusBadge>
  );
}

export function PresenceBadge({ status, message, className, showMessage = true }: { status: PresenceStatusValue; message?: string | null; className?: string; showMessage?: boolean }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 text-cell", className)}>
      <PresencePill status={status} />
      {showMessage && message && <span className="truncate text-ink-muted">{message}</span>}
    </span>
  );
}
