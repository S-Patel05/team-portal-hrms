/**
 * Pure EOD timing rules (no DB). A report belongs to a WORK DATE: the shift occurrence the
 * moment falls in, computed in the shift's anchor zone (DST-correct), so a night shift
 * that ends at 02:00 still reports for the previous day and a US-overlap shift follows ET.
 */
import { addMinutes } from "date-fns";
import { addDaysToDate, isWorkingDay, shiftWindow, workDateFor, type IsoDate, type ShiftDefinition } from "@/platform/time";

/** Fallback shift when attendance has none for the employee: 09:00–18:00 in their own zone. */
export const DEFAULT_SHIFT_START = "09:00";
export const DEFAULT_SHIFT_END = "18:00";
/** Reminder fires from 30 minutes before shift end until 2 hours after. */
export const REMINDER_LEAD_MINUTES = 30;
export const REMINDER_TAIL_MINUTES = 120;
/** A report may be written for today's work date and up to this many days back. */
export const BACKFILL_DAYS = 7;
/** Activity window around a shift (punches/completions this far outside still count). */
const EARLY_MINUTES = 240;

export function defaultShift(timezone: string): ShiftDefinition {
  return { timezone, start: DEFAULT_SHIFT_START, end: DEFAULT_SHIFT_END };
}

/** Work date an instant belongs to for a shift (late work up to 8h after shift end counts for that day). */
export function workDateAt(now: Date, shift: ShiftDefinition): IsoDate {
  return workDateFor(now, shift, { earlyMinutes: EARLY_MINUTES, lateMinutes: 480 });
}

/**
 * The contiguous instant window owned by a work date: from 4h before the shift starts until
 * 4h before the NEXT day's shift starts. Windows of consecutive days never overlap or gap,
 * so every action-item completion lands in exactly one EOD.
 */
export function workDateWindow(workDate: IsoDate, shift: ShiftDefinition): { from: Date; to: Date } {
  const from = addMinutes(shiftWindow(workDate, shift).start, -EARLY_MINUTES);
  const to = addMinutes(shiftWindow(addDaysToDate(workDate, 1), shift).start, -EARLY_MINUTES);
  return { from, to };
}

export function reminderWindow(workDate: IsoDate, shift: ShiftDefinition): { from: Date; to: Date } {
  const end = shiftWindow(workDate, shift).end;
  return { from: addMinutes(end, -REMINDER_LEAD_MINUTES), to: addMinutes(end, REMINDER_TAIL_MINUTES) };
}

export function isReminderDue(now: Date, workDate: IsoDate, shift: ShiftDefinition): boolean {
  const w = reminderWindow(workDate, shift);
  return now >= w.from && now < w.to;
}

/** Submitted after the work date's window closed (i.e. on a later day). */
export function isLateSubmission(submittedAt: Date, workDate: IsoDate, shift: ShiftDefinition): boolean {
  return submittedAt >= workDateWindow(workDate, shift).to;
}

/** Next working date after `date` per the company work week (holidays optional). */
export function nextWorkingDate(date: IsoDate, workWeek: readonly number[] = [1, 2, 3, 4, 5], holidays: readonly string[] = []): IsoDate {
  let d = addDaysToDate(date, 1);
  for (let i = 0; i < 14; i++) {
    if (isWorkingDay(d, { workWeek, holidays })) return d;
    d = addDaysToDate(d, 1);
  }
  return addDaysToDate(date, 1);
}

/** Dates a report may be written/edited for, newest first. */
export function editableDates(currentWorkDate: IsoDate): IsoDate[] {
  return Array.from({ length: BACKFILL_DAYS + 1 }, (_, i) => addDaysToDate(currentWorkDate, -i));
}

export function canWriteFor(workDate: IsoDate, currentWorkDate: IsoDate): boolean {
  return workDate <= currentWorkDate && workDate >= addDaysToDate(currentWorkDate, -BACKFILL_DAYS);
}

/** "7h 30m" from minutes. */
export function formatMinutes(m: number | null | undefined): string {
  if (m === null || m === undefined) return "—";
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}
