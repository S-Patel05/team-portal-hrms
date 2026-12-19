import { todayIn, type IsoDate } from "@/platform/time";
import { formatDate } from "@/platform/time/format";
import { DEFAULT_REGION } from "@/platform/region";
import { cityOf } from "@/components/shell/city";

/**
 * The finance module keeps its books in one zone: the company's primary time zone (company
 * settings). Every "today", "this month" and "overdue" on a finance page is counted in this zone,
 * not the viewer's, so people in different offices see the same cash, runway and overdue counts
 * at the same minute. New-entry dates default from the same zone. Client-safe (no server imports);
 * the server reads the zone with `booksZone()` / `booksToday()` from `./books-zone`.
 */

/** How the books zone reads in a sentence: "New York time". */
export function booksZoneLabel(tz: string): string {
  return `${cityOf(tz)} time`;
}

/** Today's business date in the books zone. */
export function financeToday(tz: string = DEFAULT_REGION.defaultTimezone, now: Date = new Date()): IsoDate {
  return todayIn(tz, now);
}

/** "as of Thu, Nov 26, New York time" for page standfirsts (the house date style). */
export function booksAsOfLabel(asOf: IsoDate, tz: string = DEFAULT_REGION.defaultTimezone): string {
  return `as of ${formatDate(asOf, "weekday")}, ${booksZoneLabel(tz)}`;
}
