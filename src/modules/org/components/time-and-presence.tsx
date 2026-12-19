"use client";

import { useEffect, useState } from "react";
import { type PresenceLike } from "@/components/shell/glyphs";
import { PresencePill } from "@/modules/presence/components/presence-badge";
import { cn } from "@/lib/utils";
import type { PresenceView } from "../presence-adapter";
import { zoneAbbreviation } from "@/platform/time";

/** One shared minute ticker for every clock on the page. */
const listeners = new Set<(d: Date) => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
function schedule() {
  timer = setTimeout(() => {
    const now = new Date();
    listeners.forEach((l) => l(now));
    schedule();
  }, 60_000 - (Date.now() % 60_000) + 50);
}
export function useMinuteClock(initialIso: string): Date {
  const [now, setNow] = useState(() => new Date(initialIso));
  useEffect(() => {
    listeners.add(setNow);
    const sync = setTimeout(() => setNow(new Date()), 0);
    if (!timer) schedule();
    return () => {
      clearTimeout(sync);
      listeners.delete(setNow);
      if (listeners.size === 0 && timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, []);
  return now;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string, opts: Intl.DateTimeFormatOptions) {
  const key = `${tz}|${JSON.stringify(opts)}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { ...opts, timeZone: tz });
    fmtCache.set(key, f);
  }
  return f;
}

export function zoneShort(tz: string, at: Date) {
  return zoneAbbreviation(tz, at);
}

/** "5:42 PM" in a zone (DIRECTION-V3 §10 times: "9:00 AM EST", the viewer's zone first). */
export function clockIn(tz: string, at: Date) {
  return fmt(tz, { hour: "numeric", minute: "2-digit" }).format(at);
}

/** "18:00" (a stored wall time) → "6:00 PM". */
export function wallTime(hhmm: string) {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function minutesOf(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export interface WorkingSchedule {
  start: string | null;
  end: string | null;
  days: number[] | null;
  /** Anchor zone of the hours (an attendance shift's zone); defaults to the person's zone. */
  timezone?: string | null;
}

/**
 * Is `now` inside the person's working window (handles shifts past midnight)? Evaluated in
 * the schedule's anchor zone when it has one (a US-hours shift follows New York, DST included).
 */
export function workingNow(now: Date, tz: string, schedule: WorkingSchedule) {
  if (!schedule.start || !schedule.end) return null;
  const parts = fmt(schedule.timezone ?? tz, { weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const iso = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  const s = minutesOf(schedule.start);
  const e = minutesOf(schedule.end);
  const days = schedule.days ?? [1, 2, 3, 4, 5];
  if (s < e) return days.includes(iso) && mins >= s && mins < e;
  // Overnight shift: the late part belongs to today's shift, the early part to yesterday's.
  const yesterday = iso === 1 ? 7 : iso - 1;
  return (days.includes(iso) && mins >= s) || (days.includes(yesterday) && mins < e);
}

/** "9:00 AM – 6:00 PM EST" for a schedule, or null when the person has no hours on record. */
export function shiftLabel(schedule: WorkingSchedule | null | undefined, tz: string, at: Date) {
  if (!schedule?.start || !schedule.end) return null;
  return `${wallTime(schedule.start)} – ${wallTime(schedule.end)} ${zoneShort(schedule.timezone ?? tz, at)}`;
}

/**
 * Local time as a figure (DIRECTION.md §12: 24-hour with the zone when two zones are on screen),
 * with an optional on-shift / off-shift word. Muted when the person is off their hours.
 */
export function LocalTime({
  timeZone,
  initialIso,
  schedule,
  className,
  showWorking = true,
  showZone = true,
}: {
  timeZone: string;
  initialIso: string;
  schedule?: WorkingSchedule;
  className?: string;
  showWorking?: boolean;
  showZone?: boolean;
}) {
  const now = useMinuteClock(initialIso);
  const working = schedule ? workingNow(now, timeZone, schedule) : null;
  return (
    <span className={cn("tabular inline-flex items-center gap-1.5 whitespace-nowrap", working === false ? "text-ink-muted" : "text-ink", className)} suppressHydrationWarning>
      <time dateTime={now.toISOString()} suppressHydrationWarning>
        {clockIn(timeZone, now)}
        {showZone && <span className="text-ink-muted"> {zoneShort(timeZone, now)}</span>}
      </time>
      {showWorking && working !== null && <span className={cn("text-meta", working ? "text-ok-ink" : "text-ink-2")}>{working ? "· in working hours" : "· outside working hours"}</span>}
    </span>
  );
}

/** Presence module statuses → the drawn glyph vocabulary; falls back to the four-tone summary. */
export function presenceStatus(p: PresenceView): PresenceLike {
  const known: PresenceLike[] = ["available", "away", "in_meeting", "on_break", "lunch", "prayer", "focus", "off", "on_leave", "offline"];
  return (known as string[]).includes(p.status) ? (p.status as PresenceLike) : p.tone === "busy" ? "in_meeting" : p.tone;
}

/** State mark for presence (§5.7): drawn glyph + the word, then the note and the until in Muted. */
export function untilLabel(until: string | null, timeZone?: string) {
  if (!until) return null;
  const d = new Date(until);
  if (Number.isNaN(d.getTime())) return until;
  return clockIn(timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, d);
}

export function PresenceLabel({
  presence,
  className,
  compact,
  size = 10,
  timeZone,
}: {
  presence: PresenceView | null;
  className?: string;
  compact?: boolean;
  size?: 8 | 10 | 14;
  /** The person's zone, for the "until" time. */
  timeZone?: string;
}) {
  if (!presence)
    return (
      <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-cell text-ink-muted", className)}>
        <span className="truncate">No status</span>
      </span>
    );
  // DIRECTION-V2 §2.4: the state as a coloured pill (icon + word); the note and the until follow in secondary text.
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 text-cell", className)} data-glyph-size={size}>
      <PresencePill status={presenceStatus(presence)} short={compact} size={compact ? "sm" : "default"} className="shrink-0" />
      {!compact && (presence.message || presence.until) ? (
        <span className="truncate text-ink-muted">
          {presence.message}
          {presence.message && presence.until ? " · " : ""}
          {presence.until ? `until ${untilLabel(presence.until, timeZone)}` : ""}
        </span>
      ) : null}
    </span>
  );
}
