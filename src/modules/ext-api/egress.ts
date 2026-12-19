import "server-only";

/**
 * Last line of the legal-name rule for the browser extension (EXT-10, BUILD-CONTRACT §9).
 *
 * Every /api/ext/v1 response is built from work names already (the actor cannot see legal names
 * and every DTO is an allowlist), so this guard should never fire. It exists for free text that
 * reached the database from people (a task title, a status message, a chat channel title) and
 * happens to carry a colleague's legal name: before a response leaves, each pseudonymous
 * person's legal full name (the same needles the export canaries use, `legalNameNeedles()`) is
 * replaced by "[name hidden]", and the event is logged. Needles are cached for a minute.
 */
import { legalNameNeedles } from "@/modules/org/legal-name";
import { logger } from "@/platform/logger";

export const REDACTED_NAME = "[name hidden]";
const TTL_MS = 60_000;

type G = typeof globalThis & { __kwExtNeedles?: { at: number; re: RegExp | null } };
const g = globalThis as G;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One case-insensitive, whole-word pattern for all needles (any whitespace between name parts). */
export function needlePattern(needles: readonly string[]): RegExp | null {
  const parts = needles
    .map((n) => n.trim().split(/\s+/).filter(Boolean).map(escapeRe))
    .filter((p) => p.length > 0)
    .map((p) => `(?<![\\p{L}\\p{N}])${p.join("[\\s\\u00a0]+")}(?![\\p{L}\\p{N}])`);
  return parts.length ? new RegExp(parts.join("|"), "giu") : null;
}

async function pattern(): Promise<RegExp | null> {
  const cached = g.__kwExtNeedles;
  if (cached && Date.now() - cached.at < TTL_MS) return cached.re;
  const re = needlePattern(await legalNameNeedles());
  g.__kwExtNeedles = { at: Date.now(), re };
  return re;
}

/** Tests: forget the cached needles. */
export function resetEgressCache() {
  g.__kwExtNeedles = undefined;
}

/** Replace legal names in every string of `value` (deep). Pure given the pattern. */
export function redactWith<T>(value: T, re: RegExp): { value: T; redactions: number } {
  let redactions = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const normalized = v.normalize("NFKC");
      re.lastIndex = 0;
      if (!re.test(normalized)) return v;
      return normalized.replace(re, () => {
        redactions += 1;
        return REDACTED_NAME;
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  const out = walk(value) as T;
  return { value: out, redactions };
}

/** Every string in `value`, NUL-separated (NUL is neither a letter nor whitespace, so no needle spans two values). */
function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) allStrings(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value as Record<string, unknown>)) allStrings(v, out);
  return out;
}

/** Scrub one response body. Cheap when clean: one regex test over all of its strings. */
export async function scrubLegalNames<T>(value: T, where: string): Promise<T> {
  const re = await pattern();
  if (!re) return value;
  re.lastIndex = 0;
  if (!re.test(allStrings(value).join("\u0000").normalize("NFKC"))) return value;
  const { value: clean, redactions } = redactWith(value, re);
  if (redactions > 0) logger.warn({ route: where, redactions }, "extension response carried a legal name; redacted");
  return clean;
}
