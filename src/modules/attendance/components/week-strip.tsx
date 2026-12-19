import { CircleAlert, Hourglass } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtDuration } from "./format";

export interface WeekStripDay {
  /** ISO work date. */
  date: string;
  /** "Mon" */
  weekday: string;
  /** "24" */
  dayOfMonth: string;
  /** Worked minutes (closed sessions plus the live part for today). */
  worked: number;
  isToday: boolean;
  isFuture: boolean;
  /** Not a scheduled working day (weekend or off day). */
  isOff: boolean;
  /** A session that day has no clock-out. */
  missingOut: boolean;
  /** A fix for that day is waiting for approval. */
  fixWaiting: boolean;
  /** Late by this many minutes (first session). */
  lateMinutes: number | null;
  /** Someone is clocked in on this day right now. */
  open: boolean;
}

/**
 * The week strip (SURFACE-GUIDE §7): Mon–Sun with the hours worked under each day, in LINE FORM so it
 * reads in grayscale and forced colours (DIRECTION-V3 §4.9): worked = a solid bar, off days hatched,
 * days still to come dashed, a missing clock-out a hollow ring with the words "No clock-out". Today is
 * underlined. One figure per day; the week total sits in the heading, once.
 */
export function WeekStrip({ days, className }: { days: WeekStripDay[]; className?: string }) {
  const max = Math.max(9 * 60, ...days.map((d) => d.worked));
  return (
    <ol aria-label="Hours worked each day this week" className={cn("grid grid-cols-7 gap-1.5 sm:gap-2", className)}>
      {days.map((d) => {
        const empty = d.worked === 0 && !d.open;
        const label = `${d.weekday} ${d.dayOfMonth}${d.isToday ? ", today" : ""}: ${
          d.missingOut ? "no clock-out" : d.isFuture ? "still to come" : empty ? (d.isOff ? "day off" : "no hours") : `${fmtDuration(d.worked)} worked`
        }${d.fixWaiting ? ", fix waiting for approval" : ""}${d.lateMinutes ? `, ${fmtDuration(d.lateMinutes)} late` : ""}`;
        return (
          <li key={d.date} className="flex min-w-0 flex-col items-center gap-1.5 text-center">
            <span className="sr-only">{label}</span>
            <span aria-hidden className={cn("text-meta font-semibold", d.isToday ? "text-ink underline decoration-2 underline-offset-[5px] decoration-action" : "text-ink-2")}>
              {d.weekday}
              <span className="block text-meta font-normal tabular">{d.dayOfMonth}</span>
            </span>
            <span aria-hidden className="relative flex h-16 w-full max-w-11 items-end justify-center overflow-hidden rounded-[10px] border border-line bg-surface">
              {d.isOff && empty ? (
                <span className="hatch absolute inset-0 text-line-strong" />
              ) : d.isFuture ? (
                <span className="dash-todo absolute inset-1 rounded-[7px] text-line-strong" />
              ) : d.missingOut ? (
                <span className="mb-2 grid size-6 place-items-center rounded-full border-2 border-wait-solid bg-surface" />
              ) : empty ? null : (
                <span className={cn("w-full rounded-[7px]", d.open ? "bg-ok-solid/70" : "bg-ok-solid")} style={{ height: `${Math.max(10, Math.min(100, (d.worked / max) * 100))}%` }} />
              )}
            </span>
            <span aria-hidden className={cn("tabular text-meta", d.missingOut ? "font-semibold text-wait-ink" : empty ? "text-ink-3" : "font-semibold text-ink")}>
              {d.missingOut ? (
                <span className="inline-flex items-center gap-0.5">
                  <CircleAlert className="size-3.5" />
                  <span className="max-sm:sr-only">No out</span>
                </span>
              ) : empty ? (
                "—"
              ) : (
                fmtDuration(d.worked).replace(/ /g, " ")
              )}
            </span>
            {d.fixWaiting && (
              <span aria-hidden className="inline-flex items-center text-wait-ink" title="Fix waiting for approval">
                <Hourglass className="size-3.5" />
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
