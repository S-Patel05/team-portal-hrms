/**
 * One answer to "who is working right now" (L5), used by Home's "Your team right now" and by
 * Working now, so the same minute never reads as two different counts. Client-safe and pure.
 *
 * The buckets are exclusive: a person is in exactly one.
 * - working:  clocked in and not on a break
 * - on_break: clocked in, on a break (lunch, prayer, short break)
 * - not_in:   a shift day whose shift has already started, and not clocked in
 * - later:    a shift day whose shift has not started yet ("starts at 9:00 AM")
 * - off:      clocked out for the day
 * - day_off:  not a working day for them
 */
export type PresenceBucket = "working" | "on_break" | "not_in" | "later" | "off" | "day_off";

export interface BucketSource {
  state: "working" | "on_break" | "off" | "not_started";
  isShiftDay: boolean;
  shiftStart: Date | string | null;
}

export function presenceBucket(r: BucketSource, now: Date): PresenceBucket {
  if (r.state === "working") return "working";
  if (r.state === "on_break") return "on_break";
  if (r.state === "off") return "off";
  if (!r.isShiftDay) return "day_off";
  if (!r.shiftStart) return "not_in";
  return new Date(r.shiftStart).getTime() <= now.getTime() ? "not_in" : "later";
}

/** Rows grouped by bucket; every bucket is present (possibly empty). */
export function bucketRows<T extends BucketSource>(rows: T[], now: Date): Record<PresenceBucket, T[]> {
  const out: Record<PresenceBucket, T[]> = { working: [], on_break: [], not_in: [], later: [], off: [], day_off: [] };
  for (const r of rows) out[presenceBucket(r, now)].push(r);
  return out;
}
