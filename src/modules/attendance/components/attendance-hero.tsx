"use client";

import { useRef, useState } from "react";
import { Building2, Clock, Coffee, House, LogIn, LogOut, MoonStar, Play, UtensilsCrossed } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { BREAK_LABELS, liveWorkedMinutes, MODE_LABELS, type BreakKindValue, type ClockStateDTO, type WorkModeValue } from "../dto";
import { useClock } from "./clock-control";
import { useNow } from "./hooks";
import { fmtDuration, fmtTime } from "./format";

const BREAK_ICONS = { break: Coffee, lunch: UtensilsCrossed, prayer: MoonStar } as const;
const MODE_ICONS = { office: Building2, remote: House } as const;
const BREAK_PHRASE: Record<BreakKindValue, string> = { break: "a break", lunch: "lunch", prayer: "a prayer break" };

/** The day as a route line (DIRECTION-V3 §9): only what has happened is drawn as done. */
function dayStations(s: ClockStateDTO, now: Date): RouteStation[] {
  const tz = s.timezone;
  const sessions = s.sessionsToday.filter((x) => x.status !== "superseded");
  const first = sessions[0];
  const stations: RouteStation[] = [];
  const shiftStart = s.shift?.isShiftDay ? new Date(s.shift.startIso) : null;
  const shiftEnd = s.shift?.isShiftDay ? new Date(s.shift.endIso) : null;
  if (!first) {
    const nowStation: RouteStation = { key: "now", name: `Now · ${fmtTime(now, tz)}`, when: "Not clocked in", state: "now" };
    if (shiftStart && shiftStart <= now) stations.push({ key: "start", name: "Shift started", when: fmtTime(shiftStart, tz), state: "wait" }, nowStation);
    else if (shiftStart) stations.push(nowStation, { key: "start", name: "Shift starts", when: fmtTime(shiftStart, tz), state: "todo" });
    if (shiftEnd && shiftEnd > now) stations.push({ key: "end", name: "Shift ends", when: fmtTime(shiftEnd, tz), state: "todo" });
    return stations.length > 1 ? stations : [];
  }
  stations.push({ key: "in", name: "Clocked in", when: `${fmtTime(first.clockInAt, tz)} · ${MODE_LABELS[s.open?.workMode ?? s.defaultMode]}`, state: "done" });
  // Earlier sessions today that closed (a split day) read as a clock-out each.
  for (const x of sessions.slice(0, -1)) {
    if (x.clockOutAt) stations.push({ key: `out-${x.id}`, name: "Clocked out", when: fmtTime(x.clockOutAt, tz), state: "done" });
  }
  if (s.open?.openBreak) {
    stations.push({ key: "break", name: BREAK_LABELS[s.open.openBreak.kind], when: `Since ${fmtTime(s.open.openBreak.startedAt, tz)}`, state: "break" });
  }
  if (s.open) {
    stations.push({ key: "now", name: `Now · ${fmtTime(now, tz)}`, when: `${fmtDuration(liveWorkedMinutes(s, now))} worked`, state: "now" });
    if (shiftEnd && shiftEnd > now) stations.push({ key: "end", name: "Shift ends", when: fmtTime(shiftEnd, tz), state: "todo" });
  } else {
    const last = sessions[sessions.length - 1]!;
    stations.push({ key: "out", name: "Clocked out", when: last.clockOutAt ? fmtTime(last.clockOutAt, tz) : "No clock-out", state: last.clockOutAt ? "done" : "blocked" });
  }
  return stations;
}

/**
 * The attendance hero (SURFACE-GUIDE §7, DIRECTION-V3 §9 Hero panel): the one tinted zone on the page.
 * A sentence about where you are in your day, the hours worked as the page's one figure, ONE next
 * action (filled only for Clock in and End break), then the day as a route line. Breaks are tonal and
 * Clock out is an outline, so the page never has two filled buttons. The trust line says what is
 * recorded. Shares the optimistic clock with the top-bar pill (useClock).
 */
export function AttendanceHero({ initial, workDateLabel }: { initial: ClockStateDTO; /** "Shift of Tue 24 Nov · ends 3:00 AM Wed" when the work date is not today. */ workDateLabel?: string | null }) {
  const c = useClock(initial, "attendance_page");
  const now = useNow(15_000, initial.nowIso);
  const s = c.state;
  const tz = s.timezone;
  const [mode, setMode] = useState<WorkModeValue>(initial.defaultMode);
  const primary = useRef<HTMLButtonElement>(null);
  const worked = liveWorkedMinutes(s, now);
  const onBreak = s.open?.openBreak ?? null;
  const shiftStart = s.shift?.isShiftDay ? new Date(s.shift.startIso) : null;
  const shiftEnd = s.shift?.isShiftDay ? new Date(s.shift.endIso) : null;

  let sentence: string;
  let support: string;
  if (s.open && onBreak) {
    sentence = `You’re on ${BREAK_PHRASE[onBreak.kind]}.`;
    support = `Since ${fmtTime(onBreak.startedAt, tz)} · ${fmtDuration((now.getTime() - new Date(onBreak.startedAt).getTime()) / 60_000)} so far. Press End break when you’re back.`;
  } else if (s.open) {
    const left = shiftEnd ? Math.round((shiftEnd.getTime() - now.getTime()) / 60_000) : null;
    sentence =
      shiftStart && shiftStart > now
        ? `You’re working. Your shift starts at ${fmtTime(shiftStart.toISOString(), tz)}.`
        : left !== null && left > 0
          ? `You’re working. ${fmtDuration(left)} left in your shift.`
          : left !== null
            ? "You’re working past the end of your shift."
            : "You’re working.";
    support = `Clocked in at ${fmtTime(s.open.clockInAt, tz)} · ${s.open.workMode === "office" ? "in the office" : "remote"}${s.open.lateMinutes ? ` · ${fmtDuration(s.open.lateMinutes)} after your shift started` : ""}.`;
  } else if (s.lastClockOutIso) {
    sentence = "You’re done for today.";
    support = `You clocked out at ${fmtTime(s.lastClockOutIso, tz)}. See you next shift.`;
  } else {
    sentence = "You haven’t clocked in yet.";
    support = shiftStart && shiftEnd ? `Your shift is ${fmtTime(shiftStart, tz)} – ${fmtTime(shiftEnd, tz)}. Pick where you are working today.` : s.shift ? "No shift today. Anything you clock counts as off-day work." : "No shift is set for you, so hours count on your calendar day. Ask your admin to set your shift.";
  }

  const stations = dayStations(s, now);

  return (
    <section aria-labelledby="attendance-hero-sentence" className="kw-hero overflow-hidden">
      {c.pending && <span className="kw-saving" aria-hidden />}
      <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-8 md:p-7">
        <div className="flex min-w-0 gap-4">
          <AreaTile icon={Clock} hue="sky" size="lg" className="bg-surface max-sm:hidden" />
          <div className="min-w-0">
            {workDateLabel && <p className="mb-1 text-meta font-semibold text-ink-2">{workDateLabel}</p>}
            <h2 id="attendance-hero-sentence" className="kw-hero-sentence text-ink" aria-live="polite">
              {sentence}
            </h2>
            <p className="mt-2 max-w-[60ch] text-body text-ink-2 tabular">{support}</p>
          </div>
        </div>
        {(s.open || s.lastClockOutIso) && (
          <p className="flex flex-col md:items-end md:text-right">
            <span className="kw-figure text-ink">{fmtDuration(worked)}</span>
            <span className="mt-1 text-meta font-medium text-ink-2">worked {workDateLabel ? "this shift" : "today"}</span>
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3 px-5 pb-5 md:px-7 md:pb-6">
        {!s.open && s.lastClockOutIso ? (
          // Done for the day: the day is over, so the way back in is a quiet secondary step (last place preselected).
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button ref={primary} variant="ghost" onClick={() => c.clockIn(initial.defaultMode)} aria-disabled={c.pending || undefined} className="-ml-2">
              {c.busy === "in" ? <Spinner data-icon="inline-start" /> : <LogIn data-icon="inline-start" />}
              {c.busy === "in" ? "Clocking in…" : `Clock in again · ${MODE_LABELS[initial.defaultMode]}`}
            </Button>
          </div>
        ) : !s.open ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <div role="group" aria-label="Where are you working today?" className="inline-flex h-11 rounded-[12px] border border-line bg-surface p-1">
              {(["office", "remote"] as const).map((m) => {
                const Icon = MODE_ICONS[m];
                const active = mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMode(m)}
                    className={cn(
                      "inline-flex h-full flex-1 items-center justify-center gap-1.5 rounded-[8px] px-4 text-ui font-semibold outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus sm:flex-none",
                      active ? "bg-action-tint text-action-tint-ink" : "text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                    {MODE_LABELS[m]}
                  </button>
                );
              })}
            </div>
            <Button ref={primary} size="lg" variant={s.lastClockOutIso ? "outline" : "primary"} onClick={() => c.clockIn(mode)} aria-disabled={c.pending || undefined} className="w-full sm:w-auto">
              {c.busy === "in" ? <Spinner data-icon="inline-start" /> : <LogIn data-icon="inline-start" />}
              {c.busy === "in" ? "Clocking in…" : s.lastClockOutIso ? "Clock in again" : "Clock in"}
            </Button>
          </div>
        ) : onBreak ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button ref={primary} size="lg" variant="primary" onClick={() => c.endBreak()} aria-disabled={c.pending || undefined} className="w-full sm:w-auto">
              {c.busy === "endbreak" ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
              End break
            </Button>
            <span className="text-meta text-ink-2">I’m back. Your team sees you as working again.</span>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-3 sm:flex">
              {(["break", "lunch", "prayer"] as const).map((k, i) => {
                const Icon = BREAK_ICONS[k];
                return (
                  <Button key={k} ref={i === 0 ? primary : undefined} variant={i === 0 ? "tonal" : "outline"} size="lg" onClick={() => c.startBreak(k)} aria-disabled={c.pending || undefined} className="px-4">
                    {c.busy === "break" ? <Spinner data-icon="inline-start" /> : <Icon data-icon="inline-start" />}
                    {k === "break" ? "Take a break" : k === "prayer" ? "Prayer break" : "Lunch"}
                  </Button>
                );
              })}
            </div>
            <Button variant="outline" size="lg" onClick={() => c.clockOut()} aria-disabled={c.pending || undefined} className="sm:ml-auto">
              {c.busy === "out" ? <Spinner data-icon="inline-start" /> : <LogOut data-icon="inline-start" />}
              Clock out
            </Button>
          </div>
        )}
        <p className="text-meta text-ink-2">
          {s.open && !onBreak ? (
            <>
              Working {s.open.workMode === "office" ? "from the office" : "remotely"}.{" "}
              <button
                type="button"
                className="inline-flex min-h-6 items-center rounded-[6px] font-semibold text-action-ink underline-offset-[0.2em] outline-none focus-visible:outline-2 focus-visible:outline-focus fine:hover:underline coarse:min-h-11"
                onClick={() => !c.pending && c.setMode(s.open!.workMode === "office" ? "remote" : "office")}
                aria-disabled={c.pending || undefined}
              >
                Switch to {s.open.workMode === "office" ? "remote" : "office"}
              </button>
              {" · "}
            </>
          ) : null}
          The portal records when you clock in and out. Nothing else.
        </p>
      </div>

      {stations.length > 0 && (
        <div className="border-t border-[color-mix(in_oklab,var(--action)_14%,var(--line))] px-5 pt-5 pb-4 md:px-7 md:pb-5">
          <RouteLine stations={stations} label="Your day" />
        </div>
      )}
    </section>
  );
}
