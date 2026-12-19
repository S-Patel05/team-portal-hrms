/**
 * Date-only values on documents (proposal validity, cover "Issued", baselined date, revision rows,
 * share-page dates). Pure and client-safe.
 *
 * Two kinds of value, never mixed:
 *  - CALENDAR DATES ("2026-12-01", `date` columns such as a proposal's valid-until): formatted from
 *    their digits, never through `Date`, so no server or browser time zone can move them a day.
 *  - INSTANTS printed as a date (when a version was baselined, when a copy was issued): converted to a
 *    calendar date in the document's DECLARED time zone (the pinned brand kit's `timeZone`), then
 *    formatted as above. The same instant prints the same date on every server, in PDF, DOCX and
 *    on the share page.
 */
import { isValidTimeZone, localDate, type IsoDate } from "@/platform/time";

/** Documents print dates in this zone until the brand kit declares its own (BUILD-CONTRACT §11). */
export const DEFAULT_DOCUMENT_TIME_ZONE = "America/New_York";

/** Time zones a brand kit can declare for its documents (label for the admin UI). */
export const DOCUMENT_TIME_ZONES = [
  { id: "America/New_York", label: "US Eastern (New York)" },
  { id: "America/Chicago", label: "US Central (Chicago)" },
  { id: "America/Denver", label: "US Mountain (Denver)" },
  { id: "America/Los_Angeles", label: "US Pacific (Los Angeles)" },
  { id: "America/Toronto", label: "Canada Eastern (Toronto)" },
  { id: "America/Mexico_City", label: "Mexico (Mexico City)" },
  { id: "America/Sao_Paulo", label: "Brazil (São Paulo)" },
  { id: "Europe/London", label: "UK (London)" },
  { id: "Europe/Berlin", label: "Central Europe (Berlin)" },
  { id: "Europe/Paris", label: "France (Paris)" },
  { id: "Europe/Madrid", label: "Spain (Madrid)" },
  { id: "Africa/Lagos", label: "West Africa (Lagos)" },
  { id: "Africa/Nairobi", label: "East Africa (Nairobi)" },
  { id: "Asia/Dubai", label: "Gulf (Dubai)" },
  { id: "Asia/Karachi", label: "Pakistan (Karachi)" },
  { id: "Asia/Kolkata", label: "India (Kolkata)" },
  { id: "Asia/Dhaka", label: "Bangladesh (Dhaka)" },
  { id: "Asia/Manila", label: "Philippines (Manila)" },
  { id: "Asia/Singapore", label: "Singapore" },
  { id: "Asia/Tokyo", label: "Japan (Tokyo)" },
  { id: "Australia/Sydney", label: "Australia Eastern (Sydney)" },
  { id: "Pacific/Auckland", label: "New Zealand (Auckland)" },
  { id: "UTC", label: "UTC" },
] as const;
export type DocumentTimeZone = (typeof DOCUMENT_TIME_ZONES)[number]["id"];
export const DOCUMENT_TIME_ZONE_IDS = DOCUMENT_TIME_ZONES.map((z) => z.id) as unknown as readonly [DocumentTimeZone, ...DocumentTimeZone[]];

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const MONTHS_SHORT = MONTHS_LONG.map((m) => m.slice(0, 3));
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The declared zone, or the default when missing/invalid (old share snapshots carry none). */
export function documentTimeZone(tz: string | null | undefined): string {
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_DOCUMENT_TIME_ZONE;
}

function parts(iso: string): { y: number; m: number; d: number } | null {
  const match = ISO_DATE.exec(iso);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate(); // days in month, UTC arithmetic only
  return d <= days ? { y, m, d } : null;
}

export function isCalendarDate(value: unknown): value is IsoDate {
  return typeof value === "string" && parts(value) !== null;
}

/**
 * "2026-12-01" → "1 Dec 2026" (short) or "1 December 2026" (long). Built from the digits, so the
 * result never depends on the process time zone. Invalid input returns null.
 */
export function formatCalendarDate(iso: string | null | undefined, style: "short" | "long" = "short"): string | null {
  if (!iso) return null;
  const p = parts(iso);
  if (!p) return null;
  return `${p.d} ${(style === "long" ? MONTHS_LONG : MONTHS_SHORT)[p.m - 1]} ${p.y}`;
}

/** Calendar date of an instant in the document's zone. */
export function calendarDateOf(instant: Date | string | number, timeZone: string): IsoDate {
  const t = instant instanceof Date ? instant.getTime() : typeof instant === "number" ? instant : Date.parse(instant);
  if (!Number.isFinite(t)) throw new Error(`Invalid instant "${String(instant)}"`);
  return localDate(t, documentTimeZone(timeZone));
}

/** An instant printed as a date in the document's zone ("1 Dec 2026"); "" for a missing value. */
export function formatDocumentDate(instant: Date | string | number | null | undefined, timeZone: string, style: "short" | "long" = "short"): string {
  if (instant === null || instant === undefined || instant === "") return "";
  return formatCalendarDate(calendarDateOf(instant, timeZone), style) ?? "";
}

/**
 * A value that is either a calendar date ("2026-12-01") or an already formatted label from an older
 * snapshot ("1 Dec 2026"): calendar dates are formatted, anything else is printed as stored.
 */
export function displayCalendarDate(value: string | null | undefined, style: "short" | "long" = "short"): string | null {
  if (!value) return null;
  return formatCalendarDate(value, style) ?? value;
}

/** Pure calendar arithmetic on "YYYY-MM-DD" (no local time zone involved). */
export function addCalendarDays(iso: IsoDate, days: number): IsoDate {
  const p = parts(iso);
  if (!p) throw new Error(`Invalid calendar date "${iso}"`);
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}
