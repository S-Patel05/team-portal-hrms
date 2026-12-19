import { CURRENCIES, isWholeUnitCurrency, toMajorString, type Money, type MoneyDTO } from "./index";

/**
 * Money as people read it (DIRECTION-V3 §10 formats): always the currency CODE first, so nobody has to
 * guess what "$" means: "USD 1,250.00", "INR 348,375". Whole-unit currencies (rupees, pesos …) drop
 * ".00" when there are no minor units (they are shown when there are). Display only, exact (no float maths); amounts stay integer
 * minor units everywhere else. Client-safe.
 */
export function fmtMoneyCode(m: Money | MoneyDTO): string {
  const exponent = CURRENCIES[m.currency].exponent;
  const whole = isWholeUnitCurrency(m.currency) && m.amount % 10 ** exponent === 0;
  const digits = whole ? 0 : exponent;
  const n = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(toMajorString(m as Money) as unknown as number);
  return `${m.currency} ${n}`;
}
