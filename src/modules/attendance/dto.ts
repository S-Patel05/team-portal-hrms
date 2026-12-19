/**
 * Serializable shapes passed from server components to client components. CLIENT-SAFE
 * types; the converters take server results (structurally typed, no server imports).
 * Owner: ATTENDANCE.
 */
export type WorkModeValue = "office" | "remote";
export type BreakKindValue = "break" | "lunch" | "prayer";

export interface ClockStateDTO {
  employeeId: string;
  timezone: string;
  nowIso: string;
  workDate: string;
  defaultMode: WorkModeValue;
  open: null | {
    id: string;
    clockInAt: string;
    workMode: WorkModeValue;
    lateMinutes: number | null;
    openBreak: null | { kind: BreakKindValue; startedAt: string };
    /** Break minutes already taken in this session (closed breaks + open so far, at nowIso). */
    breakMinutesSoFar: number;
  };
  /** Worked minutes today at nowIso (live part included). */
  workedMinutesToday: number;
  /** Closed sessions' worked minutes (the ticking part is computed client-side). */
  closedWorkedMinutes: number;
  /** Today's sessions in clock order, for the drawn day timeline (presentation only). */
  sessionsToday: { id: string; clockInAt: string; clockOutAt: string | null; status: string }[];
  shift: null | { name: string; timezone: string; startIso: string; endIso: string; startLocal: string; endLocal: string; isShiftDay: boolean };
  lastClockOutIso: string | null;
  readOnly: boolean;
}

interface MyDayLike {
  now: Date;
  timezone: string;
  workDate: string;
  defaultMode: WorkModeValue;
  workedMinutesToday: number;
  open: null | {
    id: string;
    clockInAt: Date;
    workMode: WorkModeValue;
    flags: { lateMinutes?: number };
    openBreak: { kind: BreakKindValue; startedAt: Date } | null;
    breakMinutesSoFar: number;
  };
  sessionsToday: { id: string; status: string; workedMinutes: number; clockInAt: Date; clockOutAt: Date | null }[];
  shift: null | { name: string; timezone: string; startLocal: string; endLocal: string; start: Date; end: Date; isShiftDay: boolean };
}

export function toClockStateDTO(day: MyDayLike, employeeId: string, readOnly: boolean): ClockStateDTO {
  const closed = day.sessionsToday.filter((s) => s.status !== "open");
  const lastOut = closed
    .map((s) => s.clockOutAt)
    .filter((d): d is Date => Boolean(d))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  return {
    employeeId,
    timezone: day.timezone,
    nowIso: day.now.toISOString(),
    workDate: day.workDate,
    defaultMode: day.defaultMode,
    open: day.open
      ? {
          id: day.open.id,
          clockInAt: day.open.clockInAt.toISOString(),
          workMode: day.open.workMode,
          lateMinutes: day.open.flags.lateMinutes ?? null,
          openBreak: day.open.openBreak ? { kind: day.open.openBreak.kind, startedAt: day.open.openBreak.startedAt.toISOString() } : null,
          breakMinutesSoFar: day.open.breakMinutesSoFar,
        }
      : null,
    workedMinutesToday: day.workedMinutesToday,
    closedWorkedMinutes: closed.reduce((n, s) => n + s.workedMinutes, 0),
    sessionsToday: day.sessionsToday.map((s) => ({ id: s.id, clockInAt: s.clockInAt.toISOString(), clockOutAt: s.clockOutAt ? s.clockOutAt.toISOString() : null, status: s.status })),
    shift: day.shift
      ? {
          name: day.shift.name,
          timezone: day.shift.timezone,
          startIso: day.shift.start.toISOString(),
          endIso: day.shift.end.toISOString(),
          startLocal: day.shift.startLocal,
          endLocal: day.shift.endLocal,
          isShiftDay: day.shift.isShiftDay,
        }
      : null,
    lastClockOutIso: lastOut ? lastOut.toISOString() : null,
    readOnly,
  };
}

/** Live worked minutes for a clock state at `now` (client-side ticking). */
export function liveWorkedMinutes(state: ClockStateDTO, now: Date): number {
  if (!state.open) return state.workedMinutesToday;
  const inAt = new Date(state.open.clockInAt).getTime();
  const openBreakMs = state.open.openBreak ? now.getTime() - new Date(state.open.openBreak.startedAt).getTime() : 0;
  const serverNow = new Date(state.nowIso).getTime();
  const breakSoFarAtServer = state.open.breakMinutesSoFar;
  // Closed breaks are fixed; an open break keeps growing after nowIso.
  const openBreakAtServerMs = state.open.openBreak ? serverNow - new Date(state.open.openBreak.startedAt).getTime() : 0;
  const closedBreakMin = breakSoFarAtServer - Math.floor(Math.max(0, openBreakAtServerMs) / 60_000);
  const breakMin = closedBreakMin + Math.floor(Math.max(0, openBreakMs) / 60_000);
  const live = Math.max(0, Math.floor((now.getTime() - inAt) / 60_000) - breakMin);
  return state.closedWorkedMinutes + live;
}

export const BREAK_LABELS: Record<BreakKindValue, string> = { break: "Break", lunch: "Lunch", prayer: "Prayer break" };
export const MODE_LABELS: Record<WorkModeValue, string> = { office: "Office", remote: "Remote" };

/** Stable key so a server refresh with new facts remounts the clock control with fresh state. */
export function clockStateKey(s: ClockStateDTO): string {
  return [s.open?.id ?? "none", s.open?.openBreak?.startedAt ?? "", s.open?.workMode ?? "", s.lastClockOutIso ?? ""].join("|");
}
