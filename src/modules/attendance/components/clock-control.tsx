"use client";

import { useEffect, useRef, useState, useTransition, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2, Coffee, House, LogIn, LogOut, MoonStar, Play, UtensilsCrossed } from "lucide-react";
import { StatusBadge } from "@/components/shell/status-badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/http/result";
import { clockInAction, clockOutAction, endBreakAction, setWorkModeAction, startBreakAction } from "../actions";
import { BREAK_LABELS, liveWorkedMinutes, MODE_LABELS, type BreakKindValue, type ClockStateDTO, type WorkModeValue } from "../dto";
import { formatDuration, formatTime, scheduleRefresh, useNow, useRefreshOn } from "./hooks";
import { DayTimeline } from "./day-timeline";

export type ClockSource = "header" | "dashboard" | "attendance_page";
type Source = ClockSource;

const BREAK_ICONS = { break: Coffee, lunch: UtensilsCrossed, prayer: MoonStar } as const;
const MODE_ICONS = { office: Building2, remote: House } as const;

/**
 * One node per screen (DIRECTION.md §3.3): on phones the bottom bar's raised node is Clock in /
 * Clock out, so the same control inside the slab is drawn as an outline there and is the node
 * only from `md` up, where the bar does not exist.
 */
const PHONE_OUTLINE = "max-lg:border-line-strong max-lg:bg-surface max-lg:text-ink max-lg:shadow-none";

/**
 * Keyboard focus after an action replaces the control (WCAG 2.4.3): the button that was
 * pressed is unmounted (Clock in → Clock out, Lunch → End lunch), and the server refresh
 * that follows remounts the whole control (it is keyed by state), either of which drops
 * focus to <body>. Each control records where focus should land next (per control, at
 * module level so it survives the remount) and we move it there after the new state
 * renders and again after the remount, but only if focus was lost or inside the control.
 */
type FocusTarget = "primary" | "secondary";
// One intent at a time (focus is singular): a newer action in another control (header vs
// Today card) replaces an older one, so two controls never compete for focus.
let focusIntent: { scope: string; target: FocusTarget; at: number } | null = null;
const FOCUS_INTENT_MS = 8_000;

function isShown(el: HTMLElement | null): el is HTMLElement {
  return !!el && el.getClientRects().length > 0;
}

function useFocusAfter(scope: string, state: unknown, primary: RefObject<HTMLElement | null>, secondary: RefObject<HTMLElement | null>, container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const intent = focusIntent;
    if (!intent || intent.scope !== scope) return;
    if (Date.now() - intent.at > FOCUS_INTENT_MS) {
      focusIntent = null;
      return;
    }
    const active = document.activeElement;
    const lost = !active || active === document.body;
    if (!lost && !(container.current && container.current.contains(active))) return;
    const [want, other] = intent.target === "primary" ? [primary, secondary] : [secondary, primary];
    // The preferred target may be hidden on phones (e.g. the header's separate Clock out).
    const el = isShown(want.current) ? want.current : other.current;
    el?.focus();
  }, [scope, state, primary, secondary, container]);
  return (target: FocusTarget) => {
    focusIntent = { scope, target, at: Date.now() };
  };
}

/** Clock actions and optimistic state shared by the pill, the Home hero and the attendance panel. */
export function useClock(initial: ClockStateDTO, source: Source) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  useRefreshOn((e) => e.channel === `employee:${initial.employeeId}` && e.data.type === "attendance.changed");

  function run<T>(label: string, fn: () => Promise<ActionResult<T>>, onOk: (data: T) => void) {
    // Buttons stay focusable while pending (aria-disabled, not disabled), so ignore repeats here.
    if (pending || busy) return;
    if (state.readOnly) {
      toast.error("You’re viewing as another user. Changes are disabled.");
      return;
    }
    setBusy(label);
    startTransition(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) {
        toast.error(r.error.message);
        scheduleRefresh(() => router.refresh(), 0);
        return;
      }
      onOk(r.data);
      scheduleRefresh(() => router.refresh(), 0);
    });
  }

  return {
    state,
    pending,
    busy,
    clockIn(mode: WorkModeValue | null) {
      run("in", () => clockInAction({ mode, source }), (d) => {
        setState((s) => ({
          ...s,
          open: { id: d.session.id, clockInAt: d.session.clockInAt, workMode: d.session.workMode, lateMinutes: d.session.lateMinutes, openBreak: null, breakMinutesSoFar: 0 },
          sessionsToday: [...s.sessionsToday, { id: d.session.id, clockInAt: d.session.clockInAt, clockOutAt: null, status: "open" }],
          nowIso: new Date().toISOString(),
        }));
        if (d.closedIncomplete) toast.warning(`Your session from ${d.closedIncomplete.workDate} had no clock-out, so it was closed as incomplete. Request a correction with the real time.`, { duration: 10_000 });
        if (d.alreadyOpen) toast.info(`You’ve been clocked in since ${formatTime(d.session.clockInAt, state.timezone)}.`);
        else toast.success(`Clocked in · ${MODE_LABELS[d.session.workMode]}${d.session.lateMinutes ? ` · ${formatDuration(d.session.lateMinutes)} after shift start` : ""}`);
      });
    },
    clockOut() {
      run("out", () => clockOutAction({ source }), (d) => {
        const outIso = d.session.clockOutAt ?? new Date().toISOString();
        setState((s) => ({
          ...s,
          open: null,
          closedWorkedMinutes: s.closedWorkedMinutes + d.session.workedMinutes,
          workedMinutesToday: s.closedWorkedMinutes + d.session.workedMinutes,
          lastClockOutIso: outIso,
          sessionsToday: s.sessionsToday.map((x) => (x.id === d.session.id ? { ...x, clockOutAt: outIso, status: d.incomplete ? "incomplete" : "closed" } : x)),
        }));
        if (d.incomplete) toast.warning("This session was open far past your shift, so it was closed without an end time. Request a correction with the time you stopped.", { duration: 10_000 });
        else if (d.alreadyClosed) toast.info("You’re already clocked out.");
        else toast.success(`Clocked out · ${formatDuration(d.session.workedMinutes)} worked`);
      });
    },
    startBreak(kind: BreakKindValue) {
      run("break", () => startBreakAction({ kind, source }), (d) => {
        setState((s) => (s.open ? { ...s, open: { ...s.open, openBreak: { kind: d.kind, startedAt: d.startedAt } }, nowIso: new Date().toISOString() } : s));
        toast.success(`${BREAK_LABELS[d.kind]} started. Your status shows ${BREAK_LABELS[d.kind]}.`);
      });
    },
    endBreak() {
      run("endbreak", () => endBreakAction({ source }), (d) => {
        setState((s) => {
          if (!s.open) return s;
          const openAtServer = s.open.openBreak ? Math.floor((new Date(s.nowIso).getTime() - new Date(s.open.openBreak.startedAt).getTime()) / 60_000) : 0;
          return { ...s, open: { ...s.open, openBreak: null, breakMinutesSoFar: s.open.breakMinutesSoFar - Math.max(0, openAtServer) + d.minutes } };
        });
        toast.success(`Welcome back · ${formatDuration(d.minutes)} break`);
      });
    },
    setMode(mode: WorkModeValue) {
      run("mode", () => setWorkModeAction({ mode, source }), (d) => {
        setState((s) => (s.open ? { ...s, open: { ...s.open, workMode: d.mode } } : s));
        toast.success(`Working from ${d.mode === "office" ? "the office" : "remote"} now`);
      });
    },
  };
}

// ------------------------------------------------------------------ header
// The top-bar clock pill and its status menu / phone sheet live in ./clock-pill.tsx (DIRECTION-V3 §9).

// ------------------------------------------------------------------ the live slab (dashboard / attendance page)

/**
 * The live surface (DIRECTION.md §7, §9): one live sentence with its drawn glyph, the one
 * Figure, the drawn day, then the most tactile controls on the screen. Clock in / Clock out
 * is the screen's node; breaks are outline; the control swaps with a 200ms crossfade and
 * the surface is the feedback. While an action is in flight a 1px saving line runs along
 * the bottom and the controls stay focusable (`aria-disabled`). Phones: 44px controls, the
 * node full width, the same action also on the bottom bar's raised node.
 */
export function ClockPanel({ initial, source }: { initial: ClockStateDTO; source: "dashboard" | "attendance_page" }) {
  const c = useClock(initial, source);
  const now = useNow(15_000, initial.nowIso);
  const s = c.state;
  const [mode, setMode] = useState<WorkModeValue>(initial.defaultMode);
  const worked = liveWorkedMinutes(s, now);
  const onBreak = s.open?.openBreak ?? null;
  const container = useRef<HTMLDivElement>(null);
  // primary: the first action of the new state (Clock in / first break / End break);
  // secondary: Clock out.
  const primary = useRef<HTMLButtonElement>(null);
  const secondary = useRef<HTMLButtonElement>(null);
  const focusAfter = useFocusAfter(`panel:${source}`, s, primary, secondary, container);
  const tz = s.timezone;

  // The state as a coloured pill (icon + word) and the facts beside it (DIRECTION-V2 §2.4).
  const badge = s.open ? (
    onBreak ? (
      <StatusBadge tone="warning">{`On ${BREAK_LABELS[onBreak.kind].toLowerCase()}`}</StatusBadge>
    ) : (
      <StatusBadge tone="success">Working</StatusBadge>
    )
  ) : s.lastClockOutIso ? (
    <StatusBadge tone="muted">Clocked out</StatusBadge>
  ) : (
    <StatusBadge tone="neutral">Not clocked in</StatusBadge>
  );
  const live = s.open
    ? onBreak
      ? `since ${formatTime(onBreak.startedAt, tz)} · ${formatDuration((now.getTime() - new Date(onBreak.startedAt).getTime()) / 60_000)} so far`
      : `Clocked in at ${formatTime(s.open.clockInAt, tz)} · ${MODE_LABELS[s.open.workMode]}`
    : s.lastClockOutIso
      ? `at ${formatTime(s.lastClockOutIso, tz)}`
      : s.shift && s.shift.isShiftDay && new Date(s.shift.startIso) > now
        ? `Your shift starts at ${formatTime(s.shift.startIso, tz)}`
        : "";

  return (
    <div ref={container} className="relative">
      {c.pending && <span className="kw-saving" aria-hidden />}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-cell text-ink-muted" aria-live="polite">
            {badge}
            {live && <span>{live}</span>}
          </p>
          <p className="kw-figure mt-2 text-ink tabular">
            {formatDuration(worked)}
            <span className="ml-2 align-baseline text-body font-normal text-ink-muted">worked today</span>
          </p>
        </div>
        {s.open?.lateMinutes ? (
          <StatusBadge tone="warning">Started {formatDuration(s.open.lateMinutes)} late</StatusBadge>
        ) : s.open && !onBreak ? (
          <StatusBadge tone="success">On time</StatusBadge>
        ) : null}
      </div>

      <DayTimeline state={s} now={now} worked={worked} className="mt-5" />

      <div key={s.open ? (onBreak ? "break" : "in") : "out"} className="kw-fade mt-5">
        {!s.open ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <span className="text-cell font-medium text-ink-muted sm:sr-only">Where are you working?</span>
            <div role="radiogroup" aria-label="Where are you working?" className="inline-flex h-11 rounded-sm bg-slab-2 p-[3px] sm:h-9">
              {(["office", "remote"] as const).map((m) => {
                const Icon = MODE_ICONS[m];
                const active = mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMode(m)}
                    className={cn(
                      "kw-control inline-flex h-full flex-1 items-center justify-center gap-1.5 rounded-[3px] px-3 text-ui transition-colors duration-(--dur-ui) ease-out sm:flex-none",
                      active ? "bg-slab text-ink shadow-slab" : "text-ink-muted fine:hover:text-ink",
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                    {MODE_LABELS[m]}
                  </button>
                );
              })}
            </div>
            <Button
              ref={primary}
              size="lg"
              onClick={() => {
                focusAfter("secondary");
                c.clockIn(mode);
              }}
              aria-disabled={c.pending || undefined}
              variant="node"
              className={cn("w-full sm:ml-auto sm:w-auto", PHONE_OUTLINE)}
            >
              {c.busy === "in" ? <Spinner data-icon="inline-start" /> : <LogIn data-icon="inline-start" />}
              Clock in
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {onBreak ? (
              <Button
                ref={primary}
                size="lg"
                variant="outline"
                onClick={() => {
                  focusAfter("secondary");
                  c.endBreak();
                }}
                aria-disabled={c.pending || undefined}
              >
                {c.busy === "endbreak" ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
                End {BREAK_LABELS[onBreak.kind].toLowerCase()}
              </Button>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:flex">
                {(["break", "lunch", "prayer"] as const).map((k, i) => {
                  const Icon = BREAK_ICONS[k];
                  return (
                    <Button
                      key={k}
                      ref={i === 0 ? primary : undefined}
                      variant="outline"
                      size="lg"
                      onClick={() => {
                        focusAfter("primary");
                        c.startBreak(k);
                      }}
                      aria-disabled={c.pending || undefined}
                      className="px-2 sm:px-4"
                    >
                      {c.busy === "break" ? <Spinner data-icon="inline-start" /> : <Icon data-icon="inline-start" />}
                      {k === "prayer" ? "Prayer" : BREAK_LABELS[k]}
                    </Button>
                  );
                })}
              </div>
            )}
            <Button
              ref={secondary}
              variant="node"
              size="lg"
              onClick={() => {
                focusAfter("primary");
                c.clockOut();
              }}
              aria-disabled={c.pending || undefined}
              className={cn("w-full sm:ml-auto sm:w-auto", PHONE_OUTLINE)}
            >
              {c.busy === "out" ? <Spinner data-icon="inline-start" /> : <LogOut data-icon="inline-start" />}
              Clock out
            </Button>
          </div>
        )}
      </div>
      {s.open && !onBreak && (
        <p className="mt-3 text-cell text-ink-muted">
          Working {s.open.workMode === "office" ? "from the office" : "remotely"}.{" "}
          <button
            type="button"
            className="rounded-xs text-ink underline underline-offset-[0.2em] decoration-line-strong fine:hover:decoration-ink aria-disabled:opacity-45"
            onClick={() => !c.pending && c.setMode(s.open!.workMode === "office" ? "remote" : "office")}
            aria-disabled={c.pending || undefined}
          >
            Switch to {s.open.workMode === "office" ? "remote" : "office"}
          </button>
        </p>
      )}
    </div>
  );
}
