"use client";

import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { zoneAbbreviation } from "@/platform/time";
import type { ClockStateDTO } from "../dto";
import { fmtDuration, fmtTime } from "./format";

const HOUR = 3_600_000;

/**
 * The drawn day (DIRECTION.md §5.16): one 6px segmented bar across the shift window.
 * Worked time is Ink, an open break is Muted at 40%, what is left of the shift is Line,
 * and "now" is a 2px tick, Signal when it is the screen's live mark and Ink when the
 * screen's node is a button. Two-pixel gaps between segments; a text legend underneath so
 * the figures never live in colour alone.
 */
export function DayTimeline({ state, now, worked, className }: { state: ClockStateDTO; now: Date; worked: number; /** @deprecated the now tick is always brand in v2. */ nowTone?: "signal" | "ink"; className?: string }) {
  const tz = state.timezone;
  const sessions = state.sessionsToday.filter((s) => s.status !== "superseded");
  const shift = state.shift;
  const t = (iso: string | Date) => (iso instanceof Date ? iso : new Date(iso)).getTime();

  // Axis: the shift window with an hour of air on each side; stretched to include every session and now.
  let from = shift ? t(shift.startIso) - HOUR : now.getTime() - 4 * HOUR;
  let to = shift ? t(shift.endIso) + HOUR : now.getTime() + 8 * HOUR;
  for (const s of sessions) {
    from = Math.min(from, t(s.clockInAt) - HOUR / 2);
    to = Math.max(to, (s.clockOutAt ? t(s.clockOutAt) : now.getTime()) + HOUR / 2);
  }
  from = Math.min(from, now.getTime() - HOUR / 2);
  to = Math.max(to, now.getTime() + HOUR / 2);
  const span = to - from;
  const x = (ms: number) => Math.min(1, Math.max(0, (ms - from) / span));

  const segments = sessions.map((s) => {
    const a = t(s.clockInAt);
    const b = s.clockOutAt ? t(s.clockOutAt) : s.status === "open" ? now.getTime() : a + 60_000;
    return { id: s.id, left: x(a), width: Math.max(0.004, x(b) - x(a)), open: s.status === "open", incomplete: s.status === "incomplete" };
  });
  const openBreak = state.open?.openBreak ? { left: x(t(state.open.openBreak.startedAt)), width: Math.max(0.004, x(now.getTime()) - x(t(state.open.openBreak.startedAt))) } : null;
  const shiftBand = shift ? { left: x(t(shift.startIso)), width: x(t(shift.endIso)) - x(t(shift.startIso)) } : null;
  const nowX = x(now.getTime());

  const remaining = shift ? Math.max(0, Math.round((t(shift.endIso) - now.getTime()) / 60_000)) : null;
  const breakSoFar = state.open?.breakMinutesSoFar ?? 0;
  const legend = [
    shift ? `Shift ${fmtTime(shift.startIso, tz)}–${fmtTime(shift.endIso, tz)} ${zoneAbbreviation(tz, now)}` : "No shift assigned",
    `Worked ${fmtDuration(worked)}`,
    breakSoFar ? `Breaks ${fmtDuration(breakSoFar)}` : null,
    remaining !== null && state.open ? (remaining > 0 ? `${fmtDuration(remaining)} of the shift left` : "Past the end of the shift") : null,
  ].filter(Boolean) as string[];

  const summary = `Day timeline. ${legend.join(". ")}. Now ${fmtTime(now, tz)}.`;

  return (
    <div className={cn("min-w-0", className)}>
      <div role="img" aria-label={summary}>
      <div className="relative h-2 @container">
        <div className="absolute inset-x-0 top-0 h-2 rounded-full bg-slab-2" aria-hidden />
        {shiftBand && shiftBand.width > 0 && (
          <div className="absolute top-0 h-2 rounded-full bg-line-strong/70" style={{ left: `${shiftBand.left * 100}%`, width: `${shiftBand.width * 100}%` }} aria-hidden />
        )}
        {segments.map((s) => (
          <div
            key={s.id}
            className={cn("absolute top-0 h-2 rounded-full shadow-[0_0_0_1px_var(--slab)]", s.incomplete ? "bg-ok-dot/45" : "bg-ok-dot")}
            style={{ left: `${s.left * 100}%`, width: `${s.width * 100}%` }}
            aria-hidden
          />
        ))}
        {openBreak && <div className="absolute top-0 h-2 rounded-full bg-warn-dot/70 shadow-[0_0_0_1px_var(--slab)]" style={{ left: `${openBreak.left * 100}%`, width: `${openBreak.width * 100}%` }} aria-hidden />}
        {/* The now tick settles into place: transform only, 240ms. */}
        <div
          className={cn("absolute -top-1 -bottom-1 left-0 w-0.5 rounded-[1px] transition-transform duration-(--dur-lift) ease-out", "bg-signal")}
          style={{ "--x": nowX, transform: "translateX(calc(var(--x) * 100cqw - 1px))" } as CSSProperties}
          aria-hidden
        />
      </div>
      {/* Hour marks under the bar: the shift's start and end, in Muted. */}
      <div className="relative mt-2 h-4 text-micro font-normal text-ink-muted tabular" aria-hidden>
        {shift && (
          <>
            <span className="absolute -translate-x-1/2" style={{ left: `${shiftBand!.left * 100}%` }}>
              {fmtTime(shift.startIso, tz)}
            </span>
            <span className="absolute -translate-x-1/2" style={{ left: `${(shiftBand!.left + shiftBand!.width) * 100}%` }}>
              {fmtTime(shift.endIso, tz)}
            </span>
          </>
        )}
      </div>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-2 text-cell text-ink-muted tabular" aria-hidden>
        {legend.map((l, i) => (
          <span key={l} className="inline-flex items-center gap-x-2">
            {i > 0 && <span>·</span>}
            {l}
          </span>
        ))}
      </p>
    </div>
  );
}
