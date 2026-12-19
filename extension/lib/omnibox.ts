import { APP_NAME } from "./env";
/**
 * Address-bar keyword "tp" (EXT-09): "tp leave" opens Leave, "tp invoice" searches action items.
 * Pure functions; the background worker wires them to `browser.omnibox`.
 */

export interface Destination {
  path: string;
  label: string;
  words: string[];
}

export const DESTINATIONS: Destination[] = [
  { path: "/dashboard", label: "Home", words: ["home", "today", "dashboard", "day"] },
  { path: "/tasks", label: "My work", words: ["tasks", "items", "action", "todo", "to-do"] },
  { path: "/leave", label: "Leave", words: ["leave", "holiday", "vacation", "off", "time off", "sick"] },
  { path: "/attendance", label: "Attendance", words: ["attendance", "clock", "hours", "timesheet"] },
  { path: "/approvals", label: "Approvals", words: ["approvals", "approve", "requests"] },
  { path: "/notifications", label: "Notifications", words: ["notifications", "inbox", "alerts", "bell"] },
  { path: "/chat", label: "Chat", words: ["chat", "messages", "dm"] },
  { path: "/eod", label: "End-of-day report", words: ["eod", "report", "end of day", "daily report"] },
  { path: "/directory", label: "People directory", words: ["people", "directory", "team", "colleagues"] },
  { path: "/settings", label: "Settings", words: ["settings", "preferences"] },
  { path: "/settings/devices", label: "Connected devices", words: ["devices", "connected", "browsers", "extension"] },
];

export interface OmniboxSuggestion {
  /** What Chrome passes back on Enter. */
  content: string;
  /** XML (Chrome's omnibox markup): already escaped. */
  description: string;
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function matchDestinations(text: string): Destination[] {
  const q = text.trim().toLowerCase();
  if (!q) return DESTINATIONS.slice(0, 5);
  const starts = DESTINATIONS.filter((d) => d.words.some((w) => w.startsWith(q)) || d.label.toLowerCase().startsWith(q));
  const contains = DESTINATIONS.filter((d) => !starts.includes(d) && (d.words.some((w) => w.includes(q)) || d.label.toLowerCase().includes(q)));
  return [...starts, ...contains];
}

/** Up to five suggestions: matching pages first, then "search action items". */
export function suggestionsFor(text: string): OmniboxSuggestion[] {
  const q = text.trim();
  const out: OmniboxSuggestion[] = matchDestinations(q)
    .slice(0, q ? 4 : 5)
    .map((d) => ({ content: `open:${d.path}`, description: `Open <match>${escapeXml(d.label)}</match> in ${APP_NAME}` }));
  if (q) out.push({ content: `search:${q}`, description: `Search tasks for <match>${escapeXml(q)}</match>` });
  return out.slice(0, 5);
}

/** The portal path for what the person entered (a suggestion's content or free text). */
export function resolveOmnibox(input: string): string {
  const text = input.trim();
  if (text.startsWith("open:")) {
    const path = text.slice(5);
    if (DESTINATIONS.some((d) => d.path === path)) return path;
  }
  if (text.startsWith("search:")) return `/tasks?q=${encodeURIComponent(text.slice(7).trim().slice(0, 120))}`;
  if (!text) return "/dashboard";
  const exact = DESTINATIONS.find((d) => d.words.includes(text.toLowerCase()) || d.label.toLowerCase() === text.toLowerCase());
  if (exact) return exact.path;
  return `/tasks?q=${encodeURIComponent(text.slice(0, 120))}`;
}
