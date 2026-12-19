import type { ReactNode } from "react";
import { CircleCheck, CircleDashed, CircleX, Contrast, Hourglass, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * v3 tones (DIRECTION-V3 §4.4) plus the v2 names modules already pass, which map onto them:
 *   ok (success)          green   done, approved, present, received, paid      check-circle
 *   wait (warning)        golden  someone is waiting, late, needs a fix         hourglass (or alert-triangle with `fix`)
 *   bad (danger)          red     overdue, declined, failed, blocked            x-circle
 *   info (signal)         blue    in progress, in review, sent, current         half-filled circle
 *   ai                    purple  AI and engine output ONLY                     sparkles
 *   neutral (muted)       grey    draft, inactive, cancelled, off               dashed circle
 */
export type StatusTone = "ok" | "wait" | "bad" | "info" | "ai" | "neutral" | "success" | "warning" | "danger" | "signal" | "muted";
type CanonicalTone = "ok" | "wait" | "bad" | "info" | "ai" | "neutral";

const CANONICAL: Record<StatusTone, CanonicalTone> = {
  ok: "ok",
  success: "ok",
  wait: "wait",
  warning: "wait",
  bad: "bad",
  danger: "bad",
  info: "info",
  signal: "info",
  ai: "ai",
  neutral: "neutral",
  muted: "neutral",
};

/**
 * Status badge (DIRECTION-V3 §4.4, §9): a 24px pill, tint + 15px icon + an ADJECTIVE ("Approved",
 * "Waiting for Leah", "Overdue"). Never a verb, never clickable, never a solid fill, and the word is
 * always there, so the state never rides on colour alone (it survives grayscale and forced colours).
 */
const ICON: Record<CanonicalTone, LucideIcon> = {
  ok: CircleCheck,
  wait: Hourglass,
  bad: CircleX,
  info: Contrast,
  ai: Sparkles,
  neutral: CircleDashed,
};

/** Common workflow statuses → tone. Modules may pass `tone` explicitly instead. */
const STATUS_TONES: Record<string, StatusTone> = {
  active: "success",
  approved: "success",
  done: "success",
  completed: "success",
  complete: "success",
  published: "success",
  reconciled: "success",
  paid: "success",
  present: "success",
  on_time: "success",
  accepted: "success",
  signed: "success",
  baselined: "success",
  submitted: "info",
  in_review: "info",
  "in review": "info",
  in_progress: "info",
  "in progress": "info",
  open: "info",
  scheduled: "info",
  sent: "info",
  processing: "info",
  prepared: "info",
  pending: "warning",
  late: "warning",
  awaiting: "warning",
  awaiting_approval: "warning",
  needs_review: "warning",
  changes_requested: "warning",
  due: "warning",
  due_soon: "warning",
  partial: "warning",
  draft: "neutral",
  waiting: "warning",
  todo: "neutral",
  queued: "neutral",
  not_started: "neutral",
  blocked: "danger",
  rejected: "danger",
  declined: "danger",
  failed: "danger",
  overdue: "danger",
  missing: "danger",
  absent: "danger",
  error: "danger",
  expired: "danger",
  inactive: "muted",
  archived: "muted",
  cancelled: "muted",
  canceled: "muted",
  closed: "muted",
  withdrawn: "muted",
  superseded: "muted",
  generated: "ai",
  extracted: "ai",
};

export function toneForStatus(status: string): StatusTone {
  return STATUS_TONES[status.toLowerCase()] ?? "neutral";
}

function humanize(s: string) {
  return s.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function StatusBadge({
  status,
  tone,
  children,
  className,
  dot = true,
  fix = false,
  size = "default",
}: {
  status?: string;
  tone?: StatusTone;
  children?: ReactNode;
  className?: string;
  /** Show the icon (default). Pass false only when the word sits beside another icon. */
  dot?: boolean;
  /** A golden "needs a fix" state: alert-triangle instead of the hourglass. */
  fix?: boolean;
  size?: "default" | "sm";
}) {
  const t = CANONICAL[tone ?? (status ? toneForStatus(status) : "neutral")];
  const Icon = t === "wait" && fix ? TriangleAlert : ICON[t];
  return (
    <span data-slot="status" data-tone={t} className={cn("kw-status", size === "sm" && "kw-status--sm", className)}>
      {dot && <Icon aria-hidden />}
      {children ?? (status ? humanize(status) : null)}
    </span>
  );
}
