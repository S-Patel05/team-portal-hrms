/**
 * Money on integer minor units. Never floats, never `numeric` for money.
 * - Values are `number` safe integers (DB: `bigint` mode "number" + currency char(3)).
 * - Cross-currency arithmetic throws. Conversion requires an explicit decimal rate string.
 * - `allocate` / `split` never lose or invent a minor unit (largest-remainder method).
 */

/**
 * Supported ISO 4217 currencies. `unit`/`subunit` spell amounts in words on slips; `wholeUnits`
 * marks currencies usually transferred and shown in whole units (minor units are still stored).
 * Which currency is the company's base and which (if any) payroll pays out in is org configuration
 * (`company_settings.base_currency` / `payout_currency`), never code.
 */
export type CurrencyInfo = {
  code: string;
  exponent: number;
  symbol: string;
  name: string;
  locale: string;
  unit: readonly [string, string];
  subunit: readonly [string, string];
  wholeUnits?: boolean;
};

export const CURRENCIES = {
  USD: { code: "USD", exponent: 2, symbol: "$", name: "US Dollar", locale: "en-US", unit: ["US Dollar", "US Dollars"], subunit: ["Cent", "Cents"] },
  EUR: { code: "EUR", exponent: 2, symbol: "€", name: "Euro", locale: "en-IE", unit: ["Euro", "Euros"], subunit: ["Cent", "Cents"] },
  GBP: { code: "GBP", exponent: 2, symbol: "£", name: "British Pound", locale: "en-GB", unit: ["Pound Sterling", "Pounds Sterling"], subunit: ["Penny", "Pence"] },
  CAD: { code: "CAD", exponent: 2, symbol: "$", name: "Canadian Dollar", locale: "en-CA", unit: ["Canadian Dollar", "Canadian Dollars"], subunit: ["Cent", "Cents"] },
  AUD: { code: "AUD", exponent: 2, symbol: "$", name: "Australian Dollar", locale: "en-AU", unit: ["Australian Dollar", "Australian Dollars"], subunit: ["Cent", "Cents"] },
  AED: { code: "AED", exponent: 2, symbol: "AED", name: "UAE Dirham", locale: "en-AE", unit: ["UAE Dirham", "UAE Dirhams"], subunit: ["Fils", "Fils"] },
  INR: { code: "INR", exponent: 2, symbol: "₹", name: "Indian Rupee", locale: "en-IN", unit: ["Indian Rupee", "Indian Rupees"], subunit: ["Paisa", "Paise"], wholeUnits: true },
  PKR: { code: "PKR", exponent: 2, symbol: "Rs", name: "Pakistani Rupee", locale: "en-PK", unit: ["Pakistani Rupee", "Pakistani Rupees"], subunit: ["Paisa", "Paisa"], wholeUnits: true },
  PHP: { code: "PHP", exponent: 2, symbol: "₱", name: "Philippine Peso", locale: "en-PH", unit: ["Philippine Peso", "Philippine Pesos"], subunit: ["Centavo", "Centavos"], wholeUnits: true },
  BDT: { code: "BDT", exponent: 2, symbol: "৳", name: "Bangladeshi Taka", locale: "en-BD", unit: ["Bangladeshi Taka", "Bangladeshi Taka"], subunit: ["Poisha", "Poisha"], wholeUnits: true },
  NGN: { code: "NGN", exponent: 2, symbol: "₦", name: "Nigerian Naira", locale: "en-NG", unit: ["Nigerian Naira", "Nigerian Naira"], subunit: ["Kobo", "Kobo"], wholeUnits: true },
  KES: { code: "KES", exponent: 2, symbol: "KSh", name: "Kenyan Shilling", locale: "en-KE", unit: ["Kenyan Shilling", "Kenyan Shillings"], subunit: ["Cent", "Cents"], wholeUnits: true },
  MXN: { code: "MXN", exponent: 2, symbol: "$", name: "Mexican Peso", locale: "es-MX", unit: ["Mexican Peso", "Mexican Pesos"], subunit: ["Centavo", "Centavos"] },
  BRL: { code: "BRL", exponent: 2, symbol: "R$", name: "Brazilian Real", locale: "pt-BR", unit: ["Brazilian Real", "Brazilian Reais"], subunit: ["Centavo", "Centavos"] },
  ZAR: { code: "ZAR", exponent: 2, symbol: "R", name: "South African Rand", locale: "en-ZA", unit: ["South African Rand", "South African Rand"], subunit: ["Cent", "Cents"] },
  SGD: { code: "SGD", exponent: 2, symbol: "$", name: "Singapore Dollar", locale: "en-SG", unit: ["Singapore Dollar", "Singapore Dollars"], subunit: ["Cent", "Cents"] },
} as const satisfies Record<string, CurrencyInfo>;

export type Currency = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as Currency[];

/** Display metadata for any supported currency (typed loosely for lookups). */
export function currencyInfo(code: Currency): CurrencyInfo {
  return CURRENCIES[code];
}

/** True for currencies usually transferred in whole units (rupees, pesos …). */
export function isWholeUnitCurrency(code: Currency): boolean {
  return Boolean(currencyInfo(code).wholeUnits);
}

/**
 * The currencies proposals and pricing may be quoted in: every supported currency. The company's
 * base currency (company settings) is the default choice.
 */
export const CORE_CURRENCIES: readonly Currency[] = CURRENCY_CODES;
export function isCoreCurrency(value: unknown): value is Currency {
  return isCurrency(value);
}

export interface Money {
  readonly amount: number; // minor units
  readonly currency: Currency;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}
export class CurrencyMismatchError extends MoneyError {
  constructor(a: Currency, b: Currency) {
    super(`Currency mismatch: ${a} vs ${b}`);
    this.name = "CurrencyMismatchError";
  }
}

export function isCurrency(value: unknown): value is Currency {
  return typeof value === "string" && value in CURRENCIES;
}

/** A stored char(3) code as a Currency (unknown codes fall back, never throw on read). */
export function asCurrency(value: unknown, fallback: Currency = "USD"): Currency {
  const v = typeof value === "string" ? value.trim().toUpperCase() : value;
  return isCurrency(v) ? v : fallback;
}

function assertSafe(amount: number | bigint): number {
  const n = typeof amount === "bigint" ? Number(amount) : amount;
  if (typeof amount === "bigint" && BigInt(n) !== amount) throw new MoneyError("Amount exceeds safe integer range");
  if (!Number.isSafeInteger(n)) throw new MoneyError(`Money amount must be a safe integer of minor units, got ${amount}`);
  return n;
}

export function money(amountMinor: number | bigint, currency: Currency): Money {
  if (!isCurrency(currency)) throw new MoneyError(`Unsupported currency ${String(currency)}`);
  return Object.freeze({ amount: assertSafe(amountMinor), currency });
}

export const zero = (currency: Currency) => money(0, currency);

/** Parse an exact decimal string ("1,234.5", "-0.01") into minor units. Rejects excess precision. */
export function fromMajor(value: string | number, currency: Currency): Money {
  const exp = CURRENCIES[currency].exponent;
  const raw = typeof value === "number" ? value.toFixed(exp) : value;
  const cleaned = raw.replace(/[,\s_]/g, "").trim();
  const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!m) throw new MoneyError(`Invalid amount "${value}"`);
  const [, sign, whole, frac = ""] = m;
  if (frac.length > exp && /[1-9]/.test(frac.slice(exp))) {
    throw new MoneyError(`Amount "${value}" has more than ${exp} decimal places`);
  }
  const minor = BigInt(whole) * 10n ** BigInt(exp) + BigInt((frac + "0".repeat(exp)).slice(0, exp) || "0");
  return money(sign === "-" ? -minor : minor, currency);
}

/** "1234.50" (no grouping) — exact. */
export function toMajorString(m: Money): string {
  const exp = CURRENCIES[m.currency].exponent;
  const neg = m.amount < 0;
  const abs = BigInt(Math.abs(m.amount)).toString().padStart(exp + 1, "0");
  const whole = abs.slice(0, abs.length - exp);
  const frac = abs.slice(abs.length - exp);
  return `${neg ? "-" : ""}${whole}${exp ? "." + frac : ""}`;
}

function same(a: Money, b: Money) {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  same(a, b);
  return money(a.amount + b.amount, a.currency);
}
export function subtract(a: Money, b: Money): Money {
  same(a, b);
  return money(a.amount - b.amount, a.currency);
}
export function negate(a: Money): Money {
  return money(-a.amount, a.currency);
}
export function multiply(a: Money, factor: number): Money {
  if (!Number.isInteger(factor)) throw new MoneyError("multiply() takes an integer factor; use convert/allocate for fractions");
  return money(BigInt(a.amount) * BigInt(factor), a.currency);
}
export function sum(items: readonly Money[], currency: Currency): Money {
  return items.reduce((acc, m) => add(acc, m), zero(currency));
}
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  same(a, b);
  return a.amount === b.amount ? 0 : a.amount < b.amount ? -1 : 1;
}
export const equals = (a: Money, b: Money) => a.currency === b.currency && a.amount === b.amount;
export const isZero = (a: Money) => a.amount === 0;
export const isNegative = (a: Money) => a.amount < 0;
export const isPositive = (a: Money) => a.amount > 0;
export function max(a: Money, b: Money) {
  return compare(a, b) >= 0 ? a : b;
}
export function min(a: Money, b: Money) {
  return compare(a, b) <= 0 ? a : b;
}

/**
 * Allocate `m` across integer (or decimal-string) ratios. Remainder minor units go to the
 * parts with the largest fractional remainders (ties: earlier index). Sum is always exact.
 */
export function allocate(m: Money, ratios: readonly (number | bigint)[]): Money[] {
  if (ratios.length === 0) throw new MoneyError("allocate() needs at least one ratio");
  const rs = ratios.map((r) => {
    const b = BigInt(r);
    if (b < 0n) throw new MoneyError("Ratios must be non-negative");
    return b;
  });
  const total = rs.reduce((a, b) => a + b, 0n);
  if (total === 0n) throw new MoneyError("Ratios must not all be zero");
  const amount = BigInt(m.amount);
  const sign = amount < 0n ? -1n : 1n;
  const abs = amount * sign;
  const parts = rs.map((r) => (abs * r) / total);
  const remainders = rs.map((r, i) => ({ i, rem: (abs * r) % total }));
  let leftover = abs - parts.reduce((a, b) => a + b, 0n);
  remainders.sort((x, y) => (y.rem === x.rem ? x.i - y.i : y.rem > x.rem ? 1 : -1));
  for (const { i } of remainders) {
    if (leftover === 0n) break;
    if (rs[i] === 0n) continue;
    parts[i] += 1n;
    leftover -= 1n;
  }
  return parts.map((p) => money(p * sign, m.currency));
}

/** Split into `n` near-equal parts; the first parts receive the remainder units. */
export function split(m: Money, n: number): Money[] {
  if (!Number.isInteger(n) || n <= 0) throw new MoneyError("split() needs a positive integer count");
  return allocate(m, Array.from({ length: n }, () => 1));
}

export type RoundingMode = "half-even" | "half-up" | "down";

function parseDecimal(rate: string): { num: bigint; den: bigint } {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(rate.trim());
  if (!m) throw new MoneyError(`Invalid decimal "${rate}"`);
  const frac = m[2] ?? "";
  return { num: BigInt(m[1] + frac), den: 10n ** BigInt(frac.length) };
}

function divRound(n: bigint, d: bigint, mode: RoundingMode): bigint {
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  let q = an / ad;
  const r = an % ad;
  if (mode !== "down" && r !== 0n) {
    const twice = r * 2n;
    if (twice > ad || (twice === ad && (mode === "half-up" || q % 2n === 1n))) q += 1n;
  }
  return q * sign;
}

/** Convert with an explicit decimal rate string (target units per 1 source unit). */
export function convert(m: Money, rate: string, to: Currency, mode: RoundingMode = "half-even"): Money {
  const { num, den } = parseDecimal(rate);
  const fromExp = BigInt(CURRENCIES[m.currency].exponent);
  const toExp = BigInt(CURRENCIES[to].exponent);
  const n = BigInt(m.amount) * num * 10n ** toExp;
  const d = den * 10n ** fromExp;
  return money(divRound(n, d, mode), to);
}

/**
 * Derived effective rate = target / source as a decimal string with `scale` places
 * (e.g. payout currency received / base currency sent). Never typed by a user (PITFALLS C2).
 */
export function ratio(target: Money, source: Money, scale = 6): string {
  if (source.amount === 0) throw new MoneyError("Cannot derive a rate from a zero amount");
  const tExp = BigInt(CURRENCIES[target.currency].exponent);
  const sExp = BigInt(CURRENCIES[source.currency].exponent);
  const n = BigInt(target.amount) * 10n ** sExp * 10n ** BigInt(scale);
  const d = BigInt(source.amount) * 10n ** tExp;
  const q = divRound(n, d, "half-even");
  const neg = q < 0n;
  const s = (neg ? -q : q).toString().padStart(scale + 1, "0");
  const out = scale ? `${s.slice(0, s.length - scale)}.${s.slice(s.length - scale)}` : s;
  return neg ? `-${out}` : out;
}

export interface FormatOptions {
  locale?: string;
  display?: "symbol" | "code" | "none";
  signDisplay?: "auto" | "always" | "exceptZero" | "never";
  compact?: boolean;
}

/** Format exactly (Intl accepts decimal strings, so no float rounding). */
export function formatMoney(m: Money, opts: FormatOptions = {}): string {
  const c = CURRENCIES[m.currency];
  const display = opts.display ?? "symbol";
  const nf = new Intl.NumberFormat(opts.locale ?? "en-US", {
    style: display === "none" ? "decimal" : "currency",
    currency: m.currency,
    currencyDisplay: display === "code" ? "code" : "narrowSymbol",
    minimumFractionDigits: opts.compact ? 0 : c.exponent,
    maximumFractionDigits: opts.compact ? 1 : c.exponent,
    notation: opts.compact ? "compact" : "standard",
    signDisplay: opts.signDisplay ?? "auto",
  });
  return nf.format(toMajorString(m) as unknown as number);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const SCALES = ["", "Thousand", "Million", "Billion", "Trillion"];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(n % 10 ? `${TENS[Math.floor(n / 10)]}-${ONES[n % 10]}` : TENS[Math.floor(n / 10)]);
  } else if (n > 0) parts.push(ONES[n]);
  return parts.join(" ");
}

export function integerToWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new MoneyError("integerToWords needs a non-negative safe integer");
  if (n === 0) return "Zero";
  const groups: string[] = [];
  let i = 0;
  while (n > 0) {
    const chunk = n % 1000;
    if (chunk) groups.unshift(`${below1000(chunk)}${SCALES[i] ? " " + SCALES[i] : ""}`);
    n = Math.floor(n / 1000);
    i++;
  }
  return groups.join(" ");
}

/** "One Thousand US Dollars Only", "Twelve Euros and Fifty Cents Only". */
export function amountInWords(m: Money): string {
  const neg = m.amount < 0;
  const abs = Math.abs(m.amount);
  const exp = 10 ** CURRENCIES[m.currency].exponent;
  const major = Math.floor(abs / exp);
  const minor = abs % exp;
  const { unit, subunit: sub } = currencyInfo(m.currency);
  let s = `${integerToWords(major)} ${major === 1 ? unit[0] : unit[1]}`;
  if (minor) s += ` and ${integerToWords(minor)} ${minor === 1 ? sub[0] : sub[1]}`;
  return `${neg ? "Minus " : ""}${s} Only`;
}

/** Serializable form for passing across the server/client boundary. */
export type MoneyDTO = { amount: number; currency: Currency };
export const toDTO = (m: Money): MoneyDTO => ({ amount: m.amount, currency: m.currency });
