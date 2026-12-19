import "server-only";
import { todayIn, type IsoDate } from "@/platform/time";
import { loadRegion } from "@/modules/settings/region";

/** The zone the books are kept in: the company's primary time zone (company settings). */
export async function booksZone(): Promise<string> {
  return (await loadRegion()).defaultTimezone;
}

/** Today's business date in the books zone. */
export async function booksToday(now: Date = new Date()): Promise<IsoDate> {
  return todayIn(await booksZone(), now);
}
