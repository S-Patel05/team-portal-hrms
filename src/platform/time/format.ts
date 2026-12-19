/**
 * The one house style for dates in UI copy: en-US, the same as `DateTimeText`
 * ("Dec 21, 2026", "Mon, Nov 23", "Thursday, November 26, 2026"). Never render a raw ISO date
 * ("2026-12-01") in the interface, notifications or emails.
 *
 * Calendar dates (`date` columns, "YYYY-MM-DD") are formatted in UTC so the day never shifts;
 * instants take the reader's zone. Client-safe (Intl only).
 */
export const DATE_LOCALE = "en-US";

export type DateStyle =
  /** Dec 21, 2026 */
  | "short"
  /** Dec 21 */
  | "dayMonth"
  /** Mon, Nov 23 */
  | "weekday"
  /** Thursday, November 26, 2026 */
  | "long"
  /** November 2026 */
  | "month"
  /** Nov 2026 */
  | "monthShort";

const OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { month: "short", day: "numeric", year: "numeric" },
  dayMonth: { month: "short", day: "numeric" },
  weekday: { weekday: "short", month: "short", day: "numeric" },
  long: { weekday: "long", month: "long", day: "numeric", year: "numeric" },
  month: { month: "long", year: "numeric" },
  monthShort: { month: "short", year: "numeric" },
};

const ISO_DATE = /^(\d{4})-(\d{2})(?:-(\d{2}))?/;

/** A calendar date ("2026-12-01", "2026-12" or a longer ISO string; only the date part is read). */
export function formatDate(isoDate: string, style: DateStyle = "short"): string {
  const m = ISO_DATE.exec(isoDate);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : 1));
  return new Intl.DateTimeFormat(DATE_LOCALE, { ...OPTIONS[style], timeZone: "UTC" }).format(d);
}

/** An instant as a calendar date in `timeZone`. */
export function formatInstantDate(instant: Date | string | number, timeZone: string, style: DateStyle = "short"): string {
  const d = instant instanceof Date ? instant : new Date(instant);
  return new Intl.DateTimeFormat(DATE_LOCALE, { ...OPTIONS[style], timeZone }).format(d);
}

/** "Dec 21 – 24, 2026"-style ranges are avoided for clarity: "Dec 21 – Dec 24, 2026", "Dec 28, 2026 – Jan 2, 2027". */
export function formatDateRange(startIso: string, endIso: string): string {
  if (startIso.slice(0, 10) === endIso.slice(0, 10)) return formatDate(startIso);
  const sameYear = startIso.slice(0, 4) === endIso.slice(0, 4);
  return `${formatDate(startIso, sameYear ? "dayMonth" : "short")} – ${formatDate(endIso)}`;
}
