/**
 * Currency-aware building blocks for the free-text price scanners and the pricing canary. Built
 * from CURRENCIES so every supported currency (code, symbol and unit word) is covered in one place:
 * a price typed as "₹45,000", "KSh 12,000", "R$ 900" or "SGD 1,200" is caught like "$1,200".
 * Pure and client-safe.
 */
import { CURRENCIES, CURRENCY_CODES } from "./index";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Symbols written before an amount. A bare "R" (rand) is too ambiguous in prose and is matched by its code. */
const SYMBOLS = [...new Set([...Object.values(CURRENCIES).map((c) => c.symbol as string), "US$", "₨", "Rs.", "Rs"])]
  .filter((s) => s !== "R" && !/^[A-Z]{3}$/.test(s))
  .sort((a, b) => b.length - a.length);

/**
 * Regex source: any supported ISO currency code ("USD|EUR|…"). PHP is left out because "PHP 8" in a
 * technical document is the language, not a price; Philippine pesos are still caught by "₱".
 */
export const CURRENCY_CODE_SOURCE = CURRENCY_CODES.filter((c) => c !== "PHP").join("|");

/** Regex source: any supported currency symbol ("US\$|R\$|KSh|\$|€|…"), longest first. */
export const CURRENCY_SYMBOL_SOURCE = SYMBOLS.map(escapeRe).join("|");

/** Regex source: plural unit words people type after amounts ("dollars|rupees|euros|…"). */
export const CURRENCY_WORD_SOURCE = "dollars|rupees|euros|pounds|pesos|naira|shillings|rand|reais|dirhams|taka";

/** The written forms of `amount` in `code` that a leak could take besides "CODE amount": "$1,200", "Rs. 1,200", "₹ 1,200". */
export function symbolForms(code: string, amount: string): string[] {
  const info = (CURRENCIES as Record<string, { symbol: string }>)[code.toUpperCase()];
  if (!info) return [];
  const sym = info.symbol;
  if (/^[A-Z]{3}$/.test(sym) || sym === "R") return [`${sym} ${amount}`];
  const forms = [`${sym}${amount}`, `${sym} ${amount}`];
  if (sym === "Rs") forms.push(`Rs. ${amount}`, `Rs.${amount}`);
  if (code.toUpperCase() === "USD") forms.push(`US$${amount}`);
  return forms;
}
