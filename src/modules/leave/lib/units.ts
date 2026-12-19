/**
 * Half-day units (CLIENT-SAFE). 1 day = 2 units. Never store or compute leave as floats.
 */
export const UNITS_PER_DAY = 2;

export function daysToUnits(days: number): number {
  const units = Math.round(days * UNITS_PER_DAY);
  if (Math.abs(units / UNITS_PER_DAY - days) > 1e-9) throw new Error(`${days} is not a whole or half day`);
  return units;
}

export function unitsToDays(units: number): number {
  return units / UNITS_PER_DAY;
}

/** "1", "1.5", "0.5" — no trailing ".0". */
export function formatDayNumber(units: number): string {
  const d = units / UNITS_PER_DAY;
  return Number.isInteger(d) ? String(d) : d.toFixed(1);
}

/** "1 day", "1.5 days", "0.5 day", "−2 days". */
export function formatUnits(units: number, opts: { signed?: boolean } = {}): string {
  const abs = Math.abs(units);
  const n = formatDayNumber(abs);
  const word = abs === UNITS_PER_DAY || abs === 1 ? "day" : "days";
  const sign = units < 0 ? "−" : opts.signed && units > 0 ? "+" : "";
  return `${sign}${n} ${word}`;
}
