/**
 * Which extensions may connect (EXTENSION_IDS) and small pure helpers for labels. No server
 * imports beyond the env reader, so the rules are unit-tested.
 */
import { env } from "@/platform/env";

const EXTENSION_ID_RE = /^[a-p]{32}$/;

/**
 * Connect needs a recent sign-in: a portal session older than this must sign in again first. A
 * stolen session cookie then cannot quietly become a 90-day browser connection, because the
 * thief would also need the person's Google sign-in.
 */
export const CONNECT_FRESH_SIGN_IN_MS = 10 * 60_000;

/** Was the session signed in recently enough to connect a browser? Unknown counts as stale. */
export function sessionFreshForConnect(signedInAt: Date | null | undefined, now: Date = new Date()): boolean {
  if (!signedInAt) return false;
  const age = now.getTime() - signedInAt.getTime();
  return Number.isFinite(age) && age <= CONNECT_FRESH_SIGN_IN_MS;
}

/** Parse EXTENSION_IDS: comma/space separated Chrome extension ids; anything malformed is ignored. */
export function parseExtensionIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const id = part.trim().toLowerCase();
    if (EXTENSION_ID_RE.test(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export function allowedExtensionIds(): string[] {
  return parseExtensionIds(env().EXTENSION_IDS);
}

export function isAllowedExtensionId(id: string | null | undefined): boolean {
  return Boolean(id) && allowedExtensionIds().includes(String(id).toLowerCase());
}

export function extensionOrigin(id: string): string {
  return `chrome-extension://${id}`;
}

/** The extension id behind an Origin header ("chrome-extension://<id>"), or null for any other origin. */
export function extensionIdFromOrigin(origin: string | null | undefined): string | null {
  if (!origin) return null;
  const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin.trim());
  return m ? m[1]! : null;
}

/** Is this Origin one of the configured extensions? */
export function isAllowedOrigin(origin: string | null | undefined): boolean {
  const id = extensionIdFromOrigin(origin);
  return id !== null && isAllowedExtensionId(id);
}

/** C0/C1 controls, zero-width characters and bidi overrides (which can disguise a label). */
const INVISIBLE_OR_CONTROL = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]", "g");

/** Remove control characters and extra spaces; at most `max` characters. */
export function cleanLabel(raw: string | null | undefined, max = 60): string {
  return (raw ?? "")
    .replace(INVISIBLE_OR_CONTROL, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** "Chrome on Windows", "Edge on macOS"… from a User-Agent; "Chrome" when unknown. */
export function deviceLabelFromUserAgent(ua: string | null | undefined): string {
  const s = ua ?? "";
  const browser = /Edg\//.test(s) ? "Edge" : /OPR\//.test(s) ? "Opera" : /Brave/.test(s) ? "Brave" : /Chrome\//.test(s) ? "Chrome" : "Chrome";
  const os = /Windows/.test(s)
    ? "Windows"
    : /CrOS/.test(s)
      ? "ChromeOS"
      : /Android/.test(s)
        ? "Android"
        : /Mac OS X|Macintosh/.test(s)
          ? "macOS"
          : /Linux/.test(s)
            ? "Linux"
            : null;
  return os ? `${browser} on ${os}` : browser;
}

/** The label to store: the extension's own (cleaned) when given, else one derived from the User-Agent. */
export function resolveDeviceLabel(given: string | null | undefined, userAgent: string | null | undefined): string {
  return cleanLabel(given) || deviceLabelFromUserAgent(userAgent);
}
