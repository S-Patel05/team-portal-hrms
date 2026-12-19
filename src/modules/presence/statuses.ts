/**
 * Presence status vocabulary and pure rules (CLIENT-SAFE: no server imports).
 * Owner: ATTENDANCE.
 */
import { addDaysToDate, isValidTimeZone, localDate, localTime, zonedInstant } from "@/platform/time";

export const PRESENCE_STATUSES = ["available", "away", "in_meeting", "on_break", "lunch", "prayer", "focus", "off", "on_leave", "offline"] as const;
export type PresenceStatusValue = (typeof PRESENCE_STATUSES)[number];

/** Statuses a person can pick by hand (PRES-01). `on_leave` and `offline` are automatic only. */
export const SETTABLE_STATUSES = ["available", "away", "in_meeting", "on_break", "lunch", "prayer", "focus", "off"] as const;
export type SettableStatus = (typeof SETTABLE_STATUSES)[number];

export type PresenceTone = "available" | "busy" | "away" | "offline";

export const STATUS_META: Record<PresenceStatusValue, { label: string; short: string; tone: PresenceTone; hint: string }> = {
  available: { label: "Available", short: "Available", tone: "available", hint: "Free to talk" },
  away: { label: "Away from desk", short: "Away", tone: "away", hint: "Back shortly" },
  in_meeting: { label: "In a meeting", short: "Meeting", tone: "busy", hint: "Replies after the meeting" },
  on_break: { label: "On break", short: "Break", tone: "away", hint: "Short break" },
  lunch: { label: "Lunch", short: "Lunch", tone: "away", hint: "Out for lunch" },
  prayer: { label: "Prayer break", short: "Prayer", tone: "away", hint: "Back in a few minutes" },
  focus: { label: "Focus / Do not disturb", short: "Focus", tone: "busy", hint: "Notifications can wait" },
  off: { label: "Off for the day", short: "Off", tone: "offline", hint: "Signed off" },
  on_leave: { label: "On leave", short: "On leave", tone: "offline", hint: "Away on approved leave" },
  offline: { label: "Not clocked in", short: "Offline", tone: "offline", hint: "Has not started the day" },
};

export function isSettableStatus(s: string): s is SettableStatus {
  return (SETTABLE_STATUSES as readonly string[]).includes(s);
}

// ------------------------------------------------------------------ expiry (PRES-02)

export const EXPIRY_PRESETS = ["30m", "1h", "2h", "4h", "until_time", "tomorrow", "never"] as const;
export type ExpiryPreset = (typeof EXPIRY_PRESETS)[number];

export const EXPIRY_LABELS: Record<ExpiryPreset, string> = {
  "30m": "For 30 minutes",
  "1h": "For 1 hour",
  "2h": "For 2 hours",
  "4h": "For 4 hours",
  until_time: "Until a time today",
  tomorrow: "Until tomorrow",
  never: "Until I change it",
};

/**
 * Resolve an expiry preset to an instant in the person's own zone. "until_time" with a
 * time already past today means that time tomorrow. "tomorrow" is the next local midnight.
 */
export function resolveExpiry(preset: ExpiryPreset, now: Date, timeZone: string, untilTime?: string | null): Date | null {
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  switch (preset) {
    case "30m":
      return new Date(now.getTime() + 30 * 60_000);
    case "1h":
      return new Date(now.getTime() + 60 * 60_000);
    case "2h":
      return new Date(now.getTime() + 120 * 60_000);
    case "4h":
      return new Date(now.getTime() + 240 * 60_000);
    case "until_time": {
      if (!untilTime || !/^([01]\d|2[0-3]):[0-5]\d$/.test(untilTime)) throw new Error("Pick a time (HH:mm).");
      const today = localDate(now, tz);
      const at = zonedInstant(today, untilTime, tz);
      return at > now ? at : zonedInstant(addDaysToDate(today, 1), untilTime, tz);
    }
    case "tomorrow":
      return zonedInstant(addDaysToDate(localDate(now, tz), 1), "00:00", tz);
    case "never":
      return null;
  }
}

/** "until 3:00 PM", "until tomorrow", "for 25 more min" — short human expiry text. */
export function describeExpiry(expiresAt: Date | string | null | undefined, now: Date, timeZone: string): string | null {
  if (!expiresAt) return null;
  const at = typeof expiresAt === "string" ? new Date(expiresAt) : expiresAt;
  const mins = Math.round((at.getTime() - now.getTime()) / 60_000);
  if (mins <= 0) return null;
  if (mins < 60) return `for ${mins} more min`;
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const sameDay = localDate(at, tz) === localDate(now, tz);
  if (!sameDay && localTime(at, tz) === "00:00" && localDate(at, tz) === addDaysToDate(localDate(now, tz), 1)) return "until tomorrow";
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(at);
  return sameDay ? `until ${time}` : `until ${new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: tz }).format(at)} ${time}`;
}

// ------------------------------------------------------------------ effective status (PRES-03)

export interface StoredPresence {
  status: PresenceStatusValue;
  message: string | null;
  expiresAt: Date | null;
  source: "manual" | "attendance" | "leave" | "system";
  setAt: Date;
}

export interface AttendanceFacts {
  /** Clocked in right now. */
  open: boolean;
  /** Kind of the open break, if on one. */
  breakKind: "break" | "lunch" | "prayer" | null;
  /** Has clocked out (or closed a session) on the current local day. */
  clockedOutToday: boolean;
  /** When the current state began (clock-in, break start, clock-out). */
  since: Date | null;
}

export interface LeaveFact {
  label: string | null;
  halfDay: boolean;
  /** Start of the leave's first day (local midnight), used to let a later manual status win. */
  startsAt: Date;
}

export interface EffectivePresence {
  status: PresenceStatusValue;
  message: string | null;
  expiresAt: Date | null;
  source: "manual" | "attendance" | "leave" | "system";
  since: Date | null;
}

const BREAK_STATUS: Record<"break" | "lunch" | "prayer", PresenceStatusValue> = { break: "on_break", lunch: "lunch", prayer: "prayer" };

export function breakKindToStatus(kind: "break" | "lunch" | "prayer"): PresenceStatusValue {
  return BREAK_STATUS[kind];
}

/**
 * Effective presence at `now`:
 *  1. an unexpired manual status wins, except during approved leave unless it was set
 *     after the leave began (someone on leave who checks in deliberately);
 *  2. approved leave covering today → On leave;
 *  3. otherwise derived from attendance: on a break → its break status, clocked in →
 *     Available, clocked out today → Off for the day, else Not clocked in.
 * An expired manual status therefore reverts on read, with no job needed.
 */
export function effectivePresence(input: {
  stored: StoredPresence | null;
  attendance: AttendanceFacts;
  leave: LeaveFact | null;
  now: Date;
}): EffectivePresence {
  const { stored, attendance, leave, now } = input;
  const manual = stored && stored.source === "manual" && (!stored.expiresAt || stored.expiresAt > now) ? stored : null;
  if (manual && (!leave || leave.halfDay || manual.setAt >= leave.startsAt)) {
    return { status: manual.status, message: manual.message, expiresAt: manual.expiresAt, source: "manual", since: manual.setAt };
  }
  if (leave && !(leave.halfDay && attendance.open)) {
    return { status: "on_leave", message: leave.label, expiresAt: null, source: "leave", since: leave.startsAt };
  }
  if (attendance.open && attendance.breakKind) {
    return { status: BREAK_STATUS[attendance.breakKind], message: null, expiresAt: null, source: "attendance", since: attendance.since };
  }
  if (attendance.open) return { status: "available", message: null, expiresAt: null, source: "attendance", since: attendance.since };
  if (attendance.clockedOutToday) return { status: "off", message: null, expiresAt: null, source: "attendance", since: attendance.since };
  return { status: "offline", message: null, expiresAt: null, source: "system", since: null };
}

/** Serializable presence for client components. */
export interface PresenceDTO {
  employeeId: string;
  status: PresenceStatusValue;
  message: string | null;
  expiresAt: string | null;
  source: "manual" | "attendance" | "leave" | "system";
  since: string | null;
  timezone: string;
}
