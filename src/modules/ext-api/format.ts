/**
 * Plain-English formatting for extension responses (pure, unit-tested). The extension shows
 * these strings as they are, so they follow the portal's house style: en-US dates
 * ("Fri, Dec 5"), times with the zone ("9:02 AM EST"), durations as "3 h 12 m".
 */
import { addDaysToDate, formatDate, isValidTimeZone, zoneAbbreviation } from "@/platform/time";

/** "3 h 12 m", "45 m", "0 m". */
export function hm(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} m`;
  return r === 0 ? `${h} h` : `${h} h ${r} m`;
}

/** "9:02 AM EST" in `timeZone`. */
export function timeWithZone(at: Date, timeZone: string): string {
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(at);
  return `${time} ${zoneAbbreviation(tz, at)}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** "Due today", "Due tomorrow", "Due Fri, Dec 5", "Overdue by 2 days"; null without a due date. */
export function dueText(dueDate: string | null, today: string, done: boolean): string | null {
  if (!dueDate) return null;
  if (!done && dueDate < today) {
    const n = daysBetween(dueDate, today);
    return `Overdue by ${n} ${n === 1 ? "day" : "days"}`;
  }
  if (dueDate === today) return "Due today";
  if (dueDate === addDaysToDate(today, 1)) return "Due tomorrow";
  return `Due ${formatDate(dueDate, "weekday")}`;
}

/** Badge text for the toolbar icon: "", "5", "99+". */
export function badgeText(count: number): string {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}

/** "EJ" from "Ravi M"; "?" when empty. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

/** First word of a work name, for greetings ("Hi Ravi"). */
export function firstWord(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** A portal path from stored data, or null when it is anything else (absolute URLs, protocol-relative paths). */
export function portalPathOrNull(href: string | null | undefined): string | null {
  if (!href || !href.startsWith("/") || href.startsWith("//") || href.startsWith("/\\")) return null;
  return href;
}

/** A title for an action item made from a web page: one line, at most 200 characters. */
export function captureTitle(raw: string): string {
  const one = raw.replace(/\s+/g, " ").trim();
  return one.length <= 200 ? one : `${one.slice(0, 199).trimEnd()}…`;
}

/** The description of an action item captured from a web page: link first, then the quote and the note. */
export function captureDescription(input: { url: string; selection?: string | null; note?: string | null }): string {
  const parts = [`Saved from ${input.url}`];
  const quote = input.selection?.trim();
  if (quote) parts.push(quote.split(/\r?\n/).map((l) => `> ${l}`).join("\n"));
  const note = input.note?.trim();
  if (note) parts.push(note);
  return parts.join("\n\n").slice(0, 5000);
}
