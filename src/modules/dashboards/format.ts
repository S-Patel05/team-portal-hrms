/**
 * Home's date words for business days stored as ISO dates ("2026-12-21"), in the v3 formats
 * (DIRECTION-V3 §10): "Mon 21 Dec" in lists, ranges "Thu 3 – Fri 4 Dec", "Mon 30 Nov – Wed 2 Dec".
 * Business days are calendar dates, so they are formatted in UTC and never shift with a time zone.
 * Client-safe and pure.
 */
const WD = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const MON = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

function parse(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`);
}

/** "Mon 21 Dec" (adds the year when it is not `thisYear`). */
export function isoListDay(iso: string, thisYear?: number): string {
  const d = parse(iso);
  const y = d.getUTCFullYear();
  return `${WD.format(d)} ${d.getUTCDate()} ${MON.format(d)}${thisYear && y !== thisYear ? ` ${y}` : ""}`;
}

/** "Thu 3 – Fri 4 Dec", "Mon 30 Nov – Wed 2 Dec", or one day "Tue 2 Dec". */
export function isoRange(from: string, to: string, thisYear?: number): string {
  if (from.slice(0, 10) === to.slice(0, 10)) return isoListDay(from, thisYear);
  const a = parse(from);
  const b = parse(to);
  const sameMonth = a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear();
  const left = sameMonth ? `${WD.format(a)} ${a.getUTCDate()}` : isoListDay(from, a.getUTCFullYear() === b.getUTCFullYear() ? b.getUTCFullYear() : undefined);
  return `${left} – ${isoListDay(to, thisYear)}`;
}

/** "1 day", "1.5 days", "0.5 day" from a day count. */
export function dayWords(days: number): string {
  const n = Number.isInteger(days) ? String(days) : days.toFixed(1).replace(/\.0$/, "");
  return `${n} ${days === 1 || days === 0.5 ? "day" : "days"}`;
}
