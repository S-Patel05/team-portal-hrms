/**
 * Plain, unambiguous dates and times for readers of English as a second language (NOTES §9), in the
 * portal's v3 shapes (DIRECTION-V3 §10): "Mon 1 Dec", "9:02 AM PKT", "3h 12m". Never month-first numerals.
 */

/** "3h 12m", "4h 08m", "45m", "0m" (the same as the portal's clock pill). */
export function formatDuration(totalMinutes: number): string {
  const m = Math.max(0, Math.floor(totalMinutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest}m`;
  return `${h}h ${String(rest).padStart(2, "0")}m`;
}

/** "3 hours 12 minutes" for screen readers. */
export function spokenDuration(totalMinutes: number): string {
  const m = Math.max(0, Math.floor(totalMinutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  const hs = h === 1 ? "1 hour" : `${h} hours`;
  const ms = rest === 1 ? "1 minute" : `${rest} minutes`;
  return h === 0 ? ms : `${hs} ${ms}`;
}

function parts(date: Date, timeZone: string | undefined, opts: Intl.DateTimeFormatOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("en-US", { ...opts, timeZone }).formatToParts(date)) out[p.type] = p.value;
  return out;
}

/** "9:02 AM" in the person's zone. */
export function formatTime(iso: string | Date, timeZone?: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const p = parts(d, timeZone, { hour: "numeric", minute: "2-digit", hour12: true });
  return `${p.hour}:${p.minute} ${p.dayPeriod?.toUpperCase() ?? ""}`.trim();
}

/** "Mon 1 Dec" for a "YYYY-MM-DD" work date (no zone shift). */
export function formatDay(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const p = parts(d, "UTC", { weekday: "short", day: "numeric", month: "short" });
  return `${p.weekday} ${p.day} ${p.month}`;
}

/** "Mon 1 Dec" for an instant, in the person's zone. */
export function formatInstantDay(iso: string, timeZone?: string): string {
  const p = parts(new Date(iso), timeZone, { weekday: "short", day: "numeric", month: "short" });
  return `${p.weekday} ${p.day} ${p.month}`;
}

/** "YYYY-MM-DD" for now in a zone. */
export function todayIn(timeZone?: string, now = new Date()): string {
  const p = parts(now, timeZone, { year: "numeric", month: "2-digit", day: "2-digit" });
  return `${p.year}-${p.month}-${p.day}`;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The same date, or the Monday after when it falls on a weekend. */
export function onWeekday(isoDate: string): string {
  const day = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
  return day === 6 ? addDays(isoDate, 2) : day === 0 ? addDays(isoDate, 1) : isoDate;
}

/** First day a leave type can start: its notice period from today, moved off a weekend. */
export function earliestLeaveStart(today: string, minNoticeDays: number): string {
  return onWeekday(addDays(today, Math.max(0, minNoticeDays)));
}

/** "just now", "5 min ago", "3 h ago", "Yesterday", "Mon 1 Dec". */
export function formatRelative(iso: string, now = Date.now(), timeZone?: string): string {
  const t = new Date(iso).getTime();
  const diff = Math.max(0, now - t);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24 && todayIn(timeZone, new Date(t)) === todayIn(timeZone, new Date(now))) return `${h} h ago`;
  if (todayIn(timeZone, new Date(t)) === addDays(todayIn(timeZone, new Date(now)), -1)) return "Yesterday";
  return formatInstantDay(iso, timeZone);
}

/** Whole minutes between two instants (never negative). */
export function minutesBetween(fromIso: string, toMs: number): number {
  return Math.max(0, Math.floor((toMs - new Date(fromIso).getTime()) / 60_000));
}

/** "1 day", "2.5 days". */
export function formatDays(days: number): string {
  const n = Math.round(days * 10) / 10;
  return `${n} ${n === 1 ? "day" : "days"}`;
}
