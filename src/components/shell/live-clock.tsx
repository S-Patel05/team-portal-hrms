"use client";

import { useEffect, useState } from "react";
import { zoneAbbreviation } from "@/platform/time";
import { clockZones, MAX_INLINE_CLOCKS, officeLabelOf } from "@/platform/region";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { cityOf } from "./city";
import { useRegion } from "./region-context";

/**
 * Re-renders on each minute boundary. Server renders the initial time; every element whose text is
 * the time carries suppressHydrationWarning (it only covers its own text), so a render that straddles
 * a minute boundary does not fail hydration.
 */
function useMinute(initialIso?: string) {
  const [now, setNow] = useState(() => (initialIso ? new Date(initialIso) : new Date()));
  useEffect(() => {
    const tick = () => setNow(new Date());
    const sync = setTimeout(tick, 0);
    const ms = 60_000 - (Date.now() % 60_000);
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(() => {
      tick();
      interval = setInterval(tick, 60_000);
    }, ms);
    return () => {
      clearTimeout(sync);
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
    };
  }, []);
  return now;
}

const hhmm = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(d);
const time12 = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(d);
const shortZone = (tz: string, at: Date) => zoneAbbreviation(tz, at);

/**
 * The viewer's zone first, then the company zones marked for the clock (company settings);
 * `zones` overrides. Every zone is returned; callers decide how many show inline.
 */
function useClockZones(timeZone: string | undefined, zones: readonly string[] | undefined): string[] {
  const region = useRegion();
  return zones ? [...zones] : clockZones(timeZone, region);
}

/** "London office" for a listed zone with a label, else the city. */
function useZoneName() {
  const region = useRegion();
  return (z: string) => officeLabelOf(z, region) ?? cityOf(z);
}

/**
 * Two clocks (DIRECTION-V3 §10 formats): "5:42 PM EST · 4:12 AM IST", tabular, the actor's zone
 * first and the other office zone (company settings) second, each a <time datetime> with a title
 * naming the city. One clock when the company has one office zone. Updates on the minute; not a
 * live region (the clock state slot announces changes, not every tick).
 */
export function TwoClocks({ timeZone, zones: zonesProp, initialIso, className, max }: { timeZone?: string; zones?: readonly string[]; initialIso?: string; className?: string; max?: number }) {
  const now = useMinute(initialIso);
  // Inline in a page header: two clocks by default; an explicit list shows up to the clock cap.
  const zones = useClockZones(timeZone, zonesProp).slice(0, max ?? (zonesProp ? MAX_INLINE_CLOCKS : 2));
  const nameOf = useZoneName();
  return (
    <span className={cn("tabular inline-flex items-center gap-1.5 whitespace-nowrap text-ink-muted", className)} suppressHydrationWarning>
      {zones.map((z, i) => (
        <span key={z} className="inline-flex items-center gap-1.5">
          {i > 0 && <span aria-hidden>·</span>}
          <time dateTime={now.toISOString()} title={nameOf(z)} suppressHydrationWarning>
            {time12(now, z)} {shortZone(z, now)}
          </time>
        </span>
      ))}
    </span>
  );
}

/**
 * The top-bar time pill (DIRECTION-V3 §6, Q16): "1:12 PM EST · 11:42 PM IST", the viewer's zone first
 * and then the company zones marked for the clock (company settings), 12-hour like every other time
 * in the app. At most MAX_INLINE_CLOCKS show inline; the rest open from a "+N" button. Hidden below
 * 1280px. Not a live region; it updates on the minute.
 */
export function TimePill({ timeZone, className }: { timeZone?: string; className?: string }) {
  const now = useMinute();
  const all = useClockZones(timeZone, undefined);
  const nameOf = useZoneName();
  const inline = all.slice(0, MAX_INLINE_CLOCKS);
  const more = all.slice(MAX_INLINE_CLOCKS);
  return (
    <span className={cn("tabular inline-flex h-10 items-center gap-2.5 rounded-[var(--r-control)] px-3 text-meta whitespace-nowrap text-ink-2", className)} suppressHydrationWarning>
      {inline.map((z, i) => (
        <span key={z} className="inline-flex items-center gap-2.5">
          {i > 0 && <span aria-hidden className="h-3.5 w-px bg-line-strong" />}
          <time dateTime={now.toISOString()} title={nameOf(z)} suppressHydrationWarning>
            <span className={cn(i === 0 ? "font-semibold text-ink" : "font-medium")} suppressHydrationWarning>
              {time12(now, z)}
            </span> {shortZone(z, now)}
          </time>
        </span>
      ))}
      {more.length > 0 && (
        <Popover>
          <PopoverTrigger
            className="kw-control inline-flex h-7 items-center rounded-full px-2 text-meta font-medium text-ink-2 transition-colors duration-(--dur-hover) fine:hover:bg-raised fine:hover:text-ink"
            aria-label={`${more.length} more time ${more.length === 1 ? "zone" : "zones"}`}
          >
            +{more.length}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 gap-0 p-2">
            <ul className="divide-y divide-line">
              {more.map((z) => (
                <li key={z} className="flex items-baseline justify-between gap-3 px-2 py-2 text-ui">
                  <span className="min-w-0 truncate text-ink">{nameOf(z)}</span>
                  <time dateTime={now.toISOString()} className="tabular shrink-0 text-ink-2" suppressHydrationWarning>
                    {time12(now, z)} {shortZone(z, now)}
                  </time>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}

/** A clock block for a zone (city · time · day). Used where one zone is the subject. */
export function LiveClock({
  timeZone,
  label,
  initialIso,
  className,
}: {
  timeZone: string;
  label: string;
  initialIso: string;
  className?: string;
}) {
  const now = useMinute(initialIso);
  const day = new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone }).format(now);
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-micro font-normal text-ink-muted">
        {label} · {zoneAbbreviation(timeZone, now)}
      </p>
      <p className="kw-figure-sm mt-1 text-ink" suppressHydrationWarning>
        <time dateTime={now.toISOString()} suppressHydrationWarning>
          {hhmm(now, timeZone)}
        </time>
      </p>
      <p className="mt-1 text-cell text-ink-muted" suppressHydrationWarning>
        {day}
      </p>
    </div>
  );
}
