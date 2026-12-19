/**
 * The employee hero's state (SURFACE-GUIDE §3.1), pure and client-safe so it is unit-tested and Home
 * can hide what the hero already says (DIRECTION-V3 R2 "say it once"). Priority order:
 * not clocked in near the shift → salary to confirm → on a break → report due within the hour (or still
 * open after clock-out) → working → done for today → no shift today → shift later today → welcome.
 */
import type { ClockStateDTO } from "@/modules/attendance/dto";

export type EmployeeHeroKind = "clock-in" | "salary" | "break" | "report" | "working" | "done" | "day-off" | "later" | "welcome";

export interface EmployeeHeroInputs {
  s: ClockStateDTO | null;
  eodOpen: boolean;
  slipWaiting: boolean;
}

export function employeeHeroKind(f: EmployeeHeroInputs, now: Date): EmployeeHeroKind {
  const s = f.s;
  if (s) {
    const start = s.shift?.isShiftDay ? new Date(s.shift.startIso) : null;
    const end = s.shift?.isShiftDay ? new Date(s.shift.endIso) : null;
    const minsToStart = start ? (start.getTime() - now.getTime()) / 60_000 : 0;
    if (!s.open && !s.lastClockOutIso && (s.shift === null || (s.shift.isShiftDay && minsToStart <= 60))) return "clock-in";
    if (f.slipWaiting) return "salary";
    if (s.open?.openBreak) return "break";
    if (f.eodOpen && ((s.open && end && (end.getTime() - now.getTime()) / 60_000 <= 60) || (!s.open && s.lastClockOutIso))) return "report";
    if (s.open) return "working";
    if (s.lastClockOutIso) return "done";
    if (s.shift && !s.shift.isShiftDay) return "day-off";
    if (start && minsToStart > 60) return "later";
  }
  return f.slipWaiting ? "salary" : "welcome";
}
