/**
 * Getting started (DIRECTION-V3 §11.1): a short list per role, shown under the Home hero for the first
 * 14 days or until done. Every item deep-links to the real screen and ticks itself when the person has
 * done the thing (no tours, no sandbox). It never blocks anything and can be hidden and reopened from
 * Help → Getting started. Client-safe.
 *
 * Foundation version: an item ticks when the server already knows it is done (passed in by Home) or
 * when the person has opened its screen in this browser. The HELP group (IMPLEMENTATION-PLAN P6)
 * replaces the visit rule with completion predicates read from real events.
 */
import type { Role } from "@/platform/authz/permissions";

export type GettingStartedId =
  | "appearance"
  | "clock-in"
  | "first-report"
  | "leave"
  | "alerts"
  | "working-now"
  | "team-reports"
  | "first-decision"
  | "delegation"
  | "payroll"
  | "shortcuts"
  | "company"
  | "add-person"
  | "onboarding"
  | "access"
  | "time-zone";

export interface GettingStartedItem {
  id: GettingStartedId;
  title: string;
  /** One plain line on why or what happens. */
  hint: string;
  href: string;
  /** Opening any path that starts with one of these counts as having seen the screen. */
  seen: string[];
  /** Visible only to people who can open the screen. */
  needs?: string[];
  /** Keyboard devices only (shortcuts). */
  keyboardOnly?: boolean;
}

const APPEARANCE: GettingStartedItem = {
  id: "appearance",
  title: "Choose how the portal looks",
  hint: "Light, dark, match your computer, or larger text.",
  href: "/profile#appearance",
  seen: [],
};
const ALERTS: GettingStartedItem = {
  id: "alerts",
  title: "Turn on alerts on this phone",
  hint: "On an iPhone, add the portal to your Home Screen first.",
  href: "/notifications?tab=preferences",
  seen: ["/notifications?tab=preferences"],
};

const BY_ROLE: Record<"employee" | "lead" | "manager" | "admin", GettingStartedItem[]> = {
  employee: [
    APPEARANCE,
    { id: "clock-in", title: "Clock in once", hint: "One tap on the Clock button at the top. The portal records when you clock in and out. Nothing else.", href: "/attendance", seen: ["/attendance"], needs: ["attendance.self"] },
    { id: "first-report", title: "Send your first end-of-day report", hint: "It's mostly filled in for you.", href: "/eod", seen: ["/eod"], needs: ["eod.self"] },
    { id: "leave", title: "See your leave and the next holiday", hint: "Your days left and the public holidays.", href: "/leave", seen: ["/leave"], needs: ["leave.self"] },
    ALERTS,
  ],
  lead: [
    APPEARANCE,
    { id: "working-now", title: "See who is working right now", hint: "Your team across every office, with local times.", href: "/team/now", seen: ["/team/now"], needs: ["attendance.team.read"] },
    { id: "team-reports", title: "Read yesterday's team reports", hint: "Blockers come first.", href: "/eod/team", seen: ["/eod/team"], needs: ["eod.team.read"] },
    { id: "first-decision", title: "Decide one request in your Inbox", hint: "You can undo it for a few seconds.", href: "/approvals", seen: ["/approvals"] },
    { id: "delegation", title: "Choose who handles your approvals when you're away", hint: "Pick a person and the dates.", href: "/approvals?tab=delegation", seen: ["/approvals?tab=delegation"] },
  ],
  manager: [
    APPEARANCE,
    { id: "first-decision", title: "Decide one request in your Inbox", hint: "Each request shows the balance and who else is out.", href: "/approvals", seen: ["/approvals"] },
    {
      id: "payroll",
      title: "Open this month's payroll",
      hint: "See what is left to check before it goes out.",
      href: "/payroll",
      seen: ["/payroll"],
      needs: ["payroll.prepare", "payroll.approve", "payroll.disburse", "payroll.publish", "compensation.view"],
    },
    { id: "delegation", title: "Set up delegation for your holidays", hint: "Someone decides for you while you're away.", href: "/approvals?tab=delegation", seen: ["/approvals?tab=delegation"] },
    { ...ALERTS, title: "Turn on approval alerts on your phone" },
    { id: "shortcuts", title: "Learn 3 shortcuts", hint: "Press ? on any page to see them. Every shortcut also has a button.", href: "#shortcuts", seen: [], keyboardOnly: true },
  ],
  admin: [
    APPEARANCE,
    { id: "company", title: "Check the work week, time zones and holidays", hint: "Everything else counts days from these.", href: "/settings", seen: ["/settings"], needs: ["settings.manage"] },
    { id: "add-person", title: "Add a person with a legal name and a work name", hint: "The legal name is only used on salary slips and contracts.", href: "/people", seen: ["/people/new", "/people"], needs: ["people.manage"] },
    { id: "onboarding", title: "Start their onboarding checklist", hint: "Each step names who does it and when.", href: "/people/checklists", seen: ["/people/checklists"], needs: ["people.manage"] },
    { id: "access", title: "Review roles and access", hint: "Who can see pay, people and projects.", href: "/admin/access", seen: ["/admin/access"], needs: ["roles.manage"] },
  ],
};

export function gettingStartedFor(role: Role, permissions: readonly string[], keyboard = true): GettingStartedItem[] {
  const list = role === "employee" ? BY_ROLE.employee : role === "team_lead" ? BY_ROLE.lead : role === "manager" ? BY_ROLE.manager : BY_ROLE.admin;
  const perms = new Set(permissions);
  return list.filter((i) => (!i.needs || i.needs.some((p) => perms.has(p))) && (keyboard || !i.keyboardOnly));
}

/* ------------------------------------------------------------------ browser state */
export const GS_COOKIE = "kw-gs";
export const VISITED_KEY = "kw-visited";
export const GS_DAYS = 14;
/** The shell marks `<main>` with the signed-in person's employee id, so browser-kept state is per person. */
export const OWNER_ATTR = "data-kw-me";

/**
 * Whose browser state this is. A shared browser (one laptop, two people) must not tick one person's
 * Getting started from another person's visits, or hide a card for both.
 */
export function currentOwner(): string | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(`[${OWNER_ATTR}]`)?.getAttribute(OWNER_ATTR) || null;
}

/** localStorage key of the visited pages for `owner` (the signed-in person by default). */
export function visitedKey(owner: string | null = currentOwner()): string {
  return owner ? `${VISITED_KEY}:${owner}` : VISITED_KEY;
}

/** Cookie name of the Getting started state for one person (read on the server, written here). */
export function gsCookieName(owner: string | null = currentOwner()): string {
  return owner ? `${GS_COOKIE}-${owner}` : GS_COOKIE;
}

export interface GettingStartedState {
  /** First time Home showed the list (ms). */
  first: number;
  hidden: boolean;
}

export function parseGsCookie(raw: string | undefined | null): GettingStartedState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as Partial<GettingStartedState>;
    return { first: typeof v.first === "number" ? v.first : Date.now(), hidden: v.hidden === true };
  } catch {
    return null;
  }
}

export function writeGsCookie(state: GettingStartedState) {
  if (typeof document === "undefined") return;
  document.cookie = `${gsCookieName()}=${encodeURIComponent(JSON.stringify(state))}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

export function readVisited(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(visitedKey()) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function recordVisit(path: string) {
  if (typeof window === "undefined") return;
  const list = readVisited();
  if (list.includes(path)) return;
  try {
    window.localStorage.setItem(visitedKey(), JSON.stringify([path, ...list].slice(0, 60)));
    window.dispatchEvent(new Event("kw:visited"));
  } catch {
    // storage unavailable: items simply tick on the server's facts
  }
}

/**
 * Visits are recorded as "pathname?search". A plain prefix ("/leave") matches that page and anything
 * under it; a prefix with a query ("/approvals?tab=delegation") matches that exact view.
 */
export function isSeen(item: GettingStartedItem, visited: readonly string[]): boolean {
  return item.seen.some((prefix) =>
    visited.some((v) => {
      if (prefix.includes("?")) return v === prefix || v.startsWith(`${prefix}&`);
      const path = v.split("?")[0]!;
      return path === prefix || path.startsWith(`${prefix}/`);
    }),
  );
}
