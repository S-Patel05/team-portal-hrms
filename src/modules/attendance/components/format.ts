/**
 * Presentation formatters for attendance surfaces (DIRECTION-V3 §10 "Formats"): figures tabular,
 * times "9:04 AM" in the viewer's zone, dates "Tue 2 Dec", durations "8h 05m". They delegate to the
 * one v3 display module (`@/platform/time/display`). CLIENT-SAFE and pure; business rules stay in
 * ../rules.ts. Owner: ATTENDANCE.
 */
import { fmtClock, fmtHm, fmtListDay } from "@/platform/time/display";

/** "8h 05m" · "45m" · "0m". `short` is accepted for older callers; v3 has one duration shape. */
export function fmtDuration(minutes: number, _opts: { short?: boolean } = {}): string {
  return fmtHm(minutes);
}

/** "5:42 PM" in `timeZone`. */
export function fmtTime(at: Date | string | number, timeZone: string): string {
  return fmtClock(at, timeZone);
}

/** "17:42" (24-hour) in `timeZone`: the value shape of `<input type="time">`, never shown as copy. */
export function fmtHHmm(at: Date | string | number, timeZone: string): string {
  const d = at instanceof Date ? at : new Date(at);
  return new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(d);
}

/** "Mon 24 Nov" from an ISO work date ("Mon 24 Nov 2026" with `year`). */
export function fmtDay(iso: string, opts: { year?: boolean } = {}): string {
  const d = fmtListDay(`${iso}T12:00:00Z`, "UTC");
  return opts.year ? `${d} ${iso.slice(0, 4)}` : d;
}

/** "Monday, 24 November 2026" from an ISO work date (read-backs). */
export function fmtDayLong(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).formatToParts(new Date(`${iso}T12:00:00Z`));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")}, ${get("day")} ${get("month")} ${get("year")}`;
}

/** "Mon 24 Nov" for an instant in a zone. */
export function fmtDayOf(at: Date | string, timeZone: string): string {
  return fmtListDay(at, timeZone);
}

/** "23–29 Nov 2026" · "Nov 2026" style range for period navigation. */
export function fmtRange(from: string, to: string): string {
  const part = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
  const day = (iso: string) => part(iso, { day: "numeric" });
  const mon = (iso: string) => part(iso, { month: "short" });
  const year = (iso: string) => part(iso, { year: "numeric" });
  if (from === to) return fmtDay(from, { year: true });
  if (from.slice(0, 7) === to.slice(0, 7)) return `${day(from)}–${day(to)} ${mon(to)} ${year(to)}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${day(from)} ${mon(from)} – ${day(to)} ${mon(to)} ${year(to)}`;
  return `${day(from)} ${mon(from)} ${year(from)} – ${day(to)} ${mon(to)} ${year(to)}`;
}

/** ISO week number for a YYYY-MM-DD date. */
export function isoWeekNumber(iso: string): number {
  const d = new Date(`${iso}T12:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const diff = (d.getTime() - firstThursday.getTime()) / 86_400_000;
  return 1 + Math.round((diff - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

/** "in 12 minutes" · "in 2 h 05 m" · "2 h 05 m ago" for a future/past instant relative to now. */
export function fmtRelative(at: Date | string, now: Date): string {
  const d = at instanceof Date ? at : new Date(at);
  const min = Math.round((d.getTime() - now.getTime()) / 60_000);
  const abs = Math.abs(min);
  const body = abs < 60 ? `${abs} minute${abs === 1 ? "" : "s"}` : fmtDuration(abs);
  return min >= 0 ? `in ${body}` : `${body} ago`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const WORDS = ["No one", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];

/** "Nine" for small counts in standfirsts, digits beyond twelve. Lower-case unless `cap`. */
export function countWord(n: number, opts: { cap?: boolean } = {}): string {
  const w = n >= 0 && n < WORDS.length ? WORDS[n] : String(n);
  return opts.cap === false ? w.toLowerCase() : w;
}
