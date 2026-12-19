import "server-only";
import type { ClockView } from "@/contracts/ext";
import { clockIn, clockOut, endBreak, getMyDay, startBreak, type MyDay } from "@/modules/attendance/service";
import type { Actor } from "@/platform/authz/actor";
import { hm, timeWithZone } from "../format";
import type { ExtHandlers } from "../types";

const ON_BREAK_TEXT = { break: "You are on a break", lunch: "You are at lunch", prayer: "You are on a prayer break" } as const;
const BREAK_NAME = { break: "Break", lunch: "Lunch", prayer: "Prayer break" } as const;

/** Clock state for the panel's clock card (EXT-03), the same facts as the portal's header clock. */
export function clockViewOf(day: MyDay): ClockView {
  const open = day.open;
  const state: ClockView["state"] = open ? (open.openBreak ? "on_break" : "in") : "out";
  return {
    state,
    stateText: !open ? "You are clocked out" : open.openBreak ? ON_BREAK_TEXT[open.openBreak.kind] : "You are clocked in",
    workDate: day.workDate,
    timezone: day.timezone,
    session: open ? { id: open.id, clockInAt: open.clockInAt.toISOString(), workMode: open.workMode, breakMinutes: open.breakMinutesSoFar } : null,
    openBreak: open?.openBreak ? { kind: open.openBreak.kind, startedAt: open.openBreak.startedAt.toISOString() } : null,
    workedMinutesToday: day.workedMinutesToday,
    breakMinutesToday: day.breakMinutesToday,
    shift: day.shift ? { name: day.shift.name, start: day.shift.start.toISOString(), end: day.shift.end.toISOString(), isShiftDay: day.shift.isShiftDay } : null,
    defaultMode: day.defaultMode,
    needsAttention: { incomplete: day.needsAttention.incomplete, pendingCorrections: day.needsAttention.pendingCorrections, href: "/attendance" },
    serverTime: day.now.toISOString(),
  };
}

export async function myClock(actor: Actor): Promise<ClockView> {
  return clockViewOf(await getMyDay(actor));
}

export const attendanceHandlers: Pick<ExtHandlers, "clockGet" | "clockIn" | "clockOut" | "breakStart" | "breakEnd"> = {
  async clockGet({ actor }) {
    return myClock(actor);
  },

  async clockIn({ actor, body }) {
    const r = await clockIn(actor, { mode: body.mode ?? null, source: "extension" });
    const clock = await myClock(actor);
    const at = timeWithZone(r.session.clockInAt, clock.timezone);
    const message = r.alreadyOpen
      ? `You were already clocked in (since ${at}).`
      : r.closedIncomplete
        ? `Clocked in at ${at}. Your last session had no clock-out, so it was closed; ask for a correction in the portal.`
        : `Clocked in at ${at}.`;
    return { clock, sessionId: r.session.id, message, unchanged: Boolean(r.alreadyOpen) };
  },

  async clockOut({ actor }) {
    const r = await clockOut(actor, { source: "extension" });
    const clock = await myClock(actor);
    const message = r.alreadyClosed
      ? "You were already clocked out."
      : r.closedIncomplete
        ? "This session was too long to close with the time now, so it was closed without an end time. Ask for a correction with your real end time."
        : `Clocked out. ${hm(clock.workedMinutesToday)} today.`;
    return { clock, sessionId: r.session.id, message, unchanged: Boolean(r.alreadyClosed) };
  },

  async breakStart({ actor, body }) {
    const r = await startBreak(actor, { kind: body.kind, source: "extension" });
    const clock = await myClock(actor);
    return {
      clock,
      sessionId: r.break.sessionId,
      message: r.alreadyOnBreak ? `You are already on a ${BREAK_NAME[body.kind].toLowerCase()}.` : `${BREAK_NAME[body.kind]} started.`,
      unchanged: r.alreadyOnBreak,
    };
  },

  async breakEnd({ actor }) {
    const r = await endBreak(actor, { source: "extension" });
    const clock = await myClock(actor);
    return { clock, sessionId: r.break.sessionId, message: `${BREAK_NAME[r.break.kind]} ended after ${hm(r.minutes)}.`, unchanged: false };
  },
};
