/**
 * v3 display formats (DIRECTION-V3 §10 "Formats"): one place for the shapes people read every day.
 *   durations  "4h 08m" · "45m"            times  "9:04 AM" in the viewer's zone (12-hour)
 *   dates      "Tue 2 Dec" in lists        read-backs  "Tuesday, 2 December 2026"
 * Client-safe and pure (Intl only). Business days stay ISO strings computed in ./index.ts.
 */

/** "4h 08m", "45m", "0m". */
export function fmtHm(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h === 0 ? `${r}m` : `${h}h ${String(r).padStart(2, "0")}m`;
}

/** "9:04 AM" in `timeZone`. */
export function fmtClock(at: Date | string | number, timeZone: string): string {
  const d = at instanceof Date ? at : new Date(at);
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(d);
}

/** "Tue 2 Dec" for an instant in a zone (lists). */
export function fmtListDay(at: Date | string | number, timeZone: string): string {
  const d = at instanceof Date ? at : new Date(at);
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}`;
}

/** "Wednesday, 25 November" (the date under the Home greeting). */
export function fmtLongDay(at: Date | string | number, timeZone: string, opts: { year?: boolean } = {}): string {
  const d = at instanceof Date ? at : new Date(at);
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "long", day: "numeric", month: "long", year: opts.year ? "numeric" : undefined, timeZone }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")}, ${get("day")} ${get("month")}${opts.year ? ` ${get("year")}` : ""}`;
}

/** The hour (0–23) of an instant in a zone. */
export function hourIn(at: Date, timeZone: string): number {
  const h = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(at);
  return Number(h) % 24;
}

/**
 * The greeting from the viewer's LOCAL clock (DIRECTION-V3 §15: never "Good morning" at 1:12 PM).
 * 5–11 morning, 12–16 afternoon, 17–21 evening, otherwise a plain "Hello" (night shifts).
 */
export function greetingFor(firstName: string, at: Date, timeZone: string): string {
  const h = hourIn(at, timeZone);
  const part = h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 17 ? "Good afternoon" : h >= 17 && h < 22 ? "Good evening" : "Hello";
  return `${part}, ${firstName}`;
}
