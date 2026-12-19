import { CURRENCIES, isCurrency, type Currency } from "@/platform/money";
import { clockZoneIds, defaultZoneOf, normalizeTimeZones, type OrgTimeZone } from "./zones";

export * from "./zones";

/**
 * Regional configuration of the organisation (company settings): the ordered list of time zones
 * the company works in (one is the default that "today" is counted in), the base (contract)
 * currency, and an optional payout currency for cross-border payroll. Nothing regional is
 * hard-coded elsewhere: every module reads these. Client-safe (no server imports); the server
 * loader lives in `@/modules/settings/region`.
 */
export interface Region {
  /** The company's zones in display order (empty = not chosen yet; the default is then UTC). */
  timeZones: OrgTimeZone[];
  /** IANA zone the company counts "today" in: the books, payroll dates and company-wide jobs. */
  defaultTimezone: string;
  /** Contract / base currency: salaries, prices and the books. */
  baseCurrency: Currency;
  /** Payout currency for cross-border payroll; null = salaries are paid in the base currency. */
  payoutCurrency: Currency | null;
}

export const DEFAULT_REGION: Readonly<Region> = Object.freeze({
  timeZones: [],
  defaultTimezone: "UTC",
  baseCurrency: "USD",
  payoutCurrency: null,
});

/** Normalise a stored row (invalid zones or currency codes fall back to the defaults). */
export function toRegion(row: { timeZones?: unknown; baseCurrency?: string | null; payoutCurrency?: string | null } | null | undefined): Region {
  const timeZones = normalizeTimeZones(row?.timeZones);
  const base = row?.baseCurrency?.trim().toUpperCase();
  const payout = row?.payoutCurrency?.trim().toUpperCase();
  const baseCurrency = isCurrency(base) ? base : DEFAULT_REGION.baseCurrency;
  const payoutCurrency = isCurrency(payout) && payout !== baseCurrency ? payout : null;
  return { timeZones, defaultTimezone: defaultZoneOf(timeZones), baseCurrency, payoutCurrency };
}

/** True once an admin (or production setup) has chosen the company's zones. */
export function zonesChosen(region: Pick<Region, "timeZones">): boolean {
  return region.timeZones.length > 0;
}

/** The office zones in display order (the default zone alone until zones are chosen). */
export function officeZones(region: Pick<Region, "timeZones" | "defaultTimezone">): string[] {
  return region.timeZones.length ? region.timeZones.map((z) => z.id) : [region.defaultTimezone];
}

/**
 * Zones for the top-bar clock: the viewer's own zone first, then every zone marked "show in the
 * clock", without repeats. The caller shows the first few inline and the rest in a popover.
 */
export function clockZones(viewerZone: string | undefined | null, region: Pick<Region, "timeZones" | "defaultTimezone">): string[] {
  const marked = region.timeZones.length ? clockZoneIds(region.timeZones) : [region.defaultTimezone];
  const all = [viewerZone ?? undefined, ...marked].filter((z): z is string => Boolean(z));
  return all.filter((z, i) => all.indexOf(z) === i);
}

/** The zone to compare against a person's own: the default zone, else the first other office zone. */
export function otherOfficeZone(viewerZone: string, region: Pick<Region, "timeZones" | "defaultTimezone">): string | null {
  const zones = officeZones(region);
  if (region.defaultTimezone !== viewerZone && zones.includes(region.defaultTimezone)) return region.defaultTimezone;
  return zones.find((z) => z !== viewerZone) ?? null;
}

/** The admin's label for a zone the company lists ("London office"), else null. */
export function officeLabelOf(zone: string, region: Pick<Region, "timeZones">): string | null {
  return region.timeZones.find((z) => z.id === zone)?.label ?? null;
}

/** Currency salaries are paid out in: the payout currency, else the base currency. */
export function payoutCurrencyOf(region: Pick<Region, "baseCurrency" | "payoutCurrency">): Currency {
  return region.payoutCurrency ?? region.baseCurrency;
}

/** True when payroll converts the base currency into a different payout currency. */
export function isCrossBorder(region: Pick<Region, "baseCurrency" | "payoutCurrency">): boolean {
  return payoutCurrencyOf(region) !== region.baseCurrency;
}

/** "PKR per USD": how an exchange rate between two currencies reads (quote units per 1 base). */
export function rateLabel(base: Currency, quote: Currency): string {
  return `${quote} per ${base}`;
}

/** "US Dollar (USD)" for selects. */
export function currencyLabel(code: Currency): string {
  return `${CURRENCIES[code].name} (${code})`;
}
