import { cn } from "@/lib/utils";
import { formatDate, formatDateRange } from "@/platform/time/format";
import { StatusBadge } from "@/components/shell/status-badge";
import { formatDayNumber } from "../lib/units";
import type { LedgerKind, LeaveStatus } from "../schema";

/**
 * Shared, server-safe leave presentation helpers. Owner: LEAVE.
 *
 * Leave types are never coloured in the interface (DIRECTION.md §3: no semantic fills, no
 * colour by category): the type is its name, state is a glyph plus a word. `TYPE_COLORS` and
 * the class helpers stay for the policy editor's stored field and for callers that compile
 * against them; they resolve to the neutral ramp.
 */

/**
 * v3 (DIRECTION-V3 §4.8): colour follows the entity on balances, unit blocks and calendars, in a fixed
 * order: Annual = chart slot 1, Casual = slot 2, Sick = slot 3, other paid types slots 4 and 5, Unpaid
 * = neutral ink. The type's NAME is always beside the colour, so it never carries meaning alone.
 */
export function leaveTypeColorClass(code: string | null | undefined, paid = true): string {
  const c = (code ?? "").toLowerCase();
  if (!paid || c.includes("unpaid")) return "text-ink-2";
  if (c.includes("annual")) return "text-chart-1";
  if (c.includes("casual")) return "text-chart-2";
  if (c.includes("sick")) return "text-chart-3";
  if (c.includes("bereave") || c.includes("compassion")) return "text-chart-4";
  return "text-chart-5";
}

/** Total of a balance in units (what "of 14" counts): entitlement plus carry-in and adjustments. */
export function balanceTotalUnits(c: { annualUnits: number; balance: { carriedIn: number; adjusted: number; available: number; used: number; pending: number } }): number {
  const b = c.balance;
  return Math.max(c.annualUnits + b.carriedIn + b.adjusted, b.available + b.used + b.pending, 0);
}

export const TYPE_COLORS = ["info", "success", "warning", "signal", "neutral"] as const;
export type TypeColor = (typeof TYPE_COLORS)[number];

export function typeDotClass(_color: string | null | undefined) {
  return "bg-ink-muted";
}

export function typeSoftClass(_color: string | null | undefined) {
  return "border-line-strong text-ink-muted";
}

export function typeBlockClass(_color: string | null | undefined) {
  return "border-line-strong bg-wash";
}

/** The type's mark: a hollow Muted glyph, identical for every type (identity is the word). */
export function TypeSwatch({ className }: { color?: string | null | undefined; className?: string }) {
  return <span aria-hidden className={cn("glyph", className)} data-shape="hollow" style={{ "--glyph-size": "0.5rem", "--glyph-color": "var(--ink-muted)" } as React.CSSProperties} />;
}

export function LeaveTypeLabel({ name, className }: { name: string; color?: string | null | undefined; className?: string }) {
  return <span className={cn("whitespace-nowrap", className)}>{name}</span>;
}

/** The words people read for each state (DIRECTION-V3 §10: Waiting · Approved · Declined, never "Rejected"). */
export const LEAVE_STATUS_WORD: Record<string, string> = { pending: "Waiting for a decision", approved: "Approved", rejected: "Declined", cancelled: "Cancelled" };

/** State word with its icon (DIRECTION-V3 §4.4): Waiting = golden hourglass · Approved · Declined · Cancelled. */
export function LeaveStatusBadge({ status, className, short }: { status: LeaveStatus | string; className?: string; /** "Waiting" instead of "Waiting for a decision". */ short?: boolean }) {
  const word = status === "pending" && short ? "Waiting" : (LEAVE_STATUS_WORD[status] ?? undefined);
  return (
    <StatusBadge status={status} className={className}>
      {word}
    </StatusBadge>
  );
}

/** A small swatch in the leave type's colour, always beside the type's name. */
export function TypeDot({ code, paid = true, className }: { code: string | null | undefined; paid?: boolean; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full bg-current", !paid && "border border-current bg-transparent", leaveTypeColorClass(code, paid), className)} />;
}

/** "2 days" / "0.5 day" with tabular figures. */
export function Days({ units, className, signed }: { units: number; className?: string; signed?: boolean }) {
  const abs = Math.abs(units);
  const sign = units < 0 ? "−" : signed && units > 0 ? "+" : "";
  const word = abs === 1 || abs === 2 ? "day" : "days";
  return (
    <span className={cn("tabular whitespace-nowrap", className)}>
      {sign}
      {formatDayNumber(abs)} {word}
    </span>
  );
}

export const LEDGER_KIND_LABELS: Record<LedgerKind, string> = {
  accrual: "Earned",
  reserve: "Held while a request waits",
  release: "Hold given back",
  consume: "Leave taken",
  reversal: "Leave cancelled",
  adjustment: "Changed by an admin",
  calendar_adjustment: "Recounted after a holiday change",
  year_end_close: "Year closed",
  carry_over: "Carried over",
  carry_over_expire: "Carried-over days expired",
};

/** "Dec 21, 2026" (house style, src/platform/time/format.ts) from an ISO date; the calendar day never shifts. */
export function formatIsoDate(date: string, style: "short" | "long" | "weekday" | "dayMonth" | "month" = "short") {
  return formatDate(date, style);
}

export function formatPeriod(r: { startDate: string; endDate: string; startPortion?: string; endPortion?: string }) {
  if (r.startDate === r.endDate) {
    const half = r.startPortion === "first_half" ? ", first half" : r.startPortion === "second_half" ? ", second half" : "";
    return `${formatDate(r.startDate)}${half}`;
  }
  return formatDateRange(r.startDate, r.endDate);
}

/** "Thu 4 – Fri 5 Dec" for standfirsts: weekday-led, year only when it differs from today's. */
export function formatPeriodSpoken(r: { startDate: string; endDate: string; startPortion?: string; endPortion?: string }, today: string) {
  const sameYear = r.startDate.slice(0, 4) === today.slice(0, 4) && r.endDate.slice(0, 4) === today.slice(0, 4);
  const one = (d: string) => (sameYear ? formatDate(d, "weekday") : formatDate(d, "short"));
  if (r.startDate === r.endDate) {
    const half = r.startPortion === "first_half" ? " (first half)" : r.startPortion === "second_half" ? " (second half)" : "";
    return `${one(r.startDate)}${half}`;
  }
  return `${one(r.startDate)} – ${one(r.endDate)}`;
}
