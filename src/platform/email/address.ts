import { EmailDeliveryError } from "./errors";

/**
 * Header-injection guards. Every value that ends up in a header (To, From name, Reply-To,
 * Subject) passes through here first. Nodemailer also encodes headers, but we refuse
 * suspicious input outright rather than rely on encoding.
 */

// Control characters (incl. CR/LF/TAB/NUL/DEL) and Unicode line/paragraph separators.
const CONTROL = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;
const CONTROL_RUN = /[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g;

const LOCAL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/**
 * Validate and normalize ONE plain email address (no display name, no lists). Lowercases the
 * domain. Throws a permanent `invalid_recipient` EmailDeliveryError otherwise.
 */
export function normalizeAddress(input: unknown): string {
  const bad = () => new EmailDeliveryError("invalid_recipient", "permanent");
  if (typeof input !== "string") throw bad();
  if (CONTROL.test(input)) throw bad();
  const value = input.trim();
  if (value.length < 3 || value.length > 254) throw bad();
  const at = value.lastIndexOf("@");
  if (at <= 0 || at !== value.indexOf("@")) throw bad();
  const local = value.slice(0, at);
  const domain = value.slice(at + 1).toLowerCase();
  if (local.length > 64 || !LOCAL.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..")) throw bad();
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || !/^[a-z]{2,63}$/i.test(labels.at(-1)!)) throw bad();
  return `${local}@${domain}`;
}

export function isValidAddress(input: unknown): boolean {
  try {
    normalizeAddress(input);
    return true;
  } catch {
    return false;
  }
}

/**
 * Make free text safe for a single header line: control characters (CR/LF included) become
 * spaces, whitespace collapses, and the result is capped at `max` characters.
 */
export function sanitizeHeaderText(input: string | null | undefined, max = 200): string {
  const flat = (input ?? "").replace(CONTROL_RUN, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** Display names additionally lose characters that would let them pose as an address list. */
export function sanitizeDisplayName(input: string | null | undefined, max = 80): string {
  return sanitizeHeaderText((input ?? "").replace(/[<>",;:@\\]/g, " "), max);
}

/** "e***@domain.com" for logs: enough to correlate, not enough to harvest. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${address[0]}***@${address.slice(at + 1)}`;
}
