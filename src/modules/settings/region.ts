import "server-only";
import { cache } from "react";
import { toRegion, type Region } from "@/platform/region";
import { todayIn } from "@/platform/time";
import { loadCompanySettings } from "./service";

/**
 * The organisation's regional settings (zones and currencies), read once per request. Not
 * actor-scoped: zones and currency codes are non-sensitive.
 */
export const loadRegion = cache(async (): Promise<Region> => toRegion(await loadCompanySettings()));

/** The company's primary time zone ("today", daily jobs and new people default to it). */
export async function orgTimezone(): Promise<string> {
  return (await loadRegion()).defaultTimezone;
}

/** Today's date in the company's primary time zone. */
export async function orgToday(now: Date = new Date()): Promise<string> {
  return todayIn(await orgTimezone(), now);
}
