/**
 * My space (ME-01..06): personal to-dos, notes and reminders. CLIENT-SAFE constants shared by the
 * schema, the service, the forms and the extension handlers.
 *
 * The privacy rule, in one place: everything in My space belongs to exactly one person (the owner)
 * and is read and written only by that person, signed in as themselves. Managers, admins, Super
 * Admins and "view as" never see it; it is never written into audit payloads, search, the AI
 * context or EOD prefill. Work that others should see is an Action item (src/modules/tasks).
 */

export const TODO_PRIORITIES = ["normal", "high"] as const;
export type TodoPriority = (typeof TODO_PRIORITIES)[number];

/** The four to-do views (ME-02). */
export const TODO_VIEWS = ["today", "upcoming", "someday", "done"] as const;
export type TodoView = (typeof TODO_VIEWS)[number];
export const TODO_VIEW_LABEL: Record<TodoView, string> = { today: "Today", upcoming: "Upcoming", someday: "Someday", done: "Done" };

/** Note colour labels (ME-03): area hues, so they read in light, dark and high contrast. */
export const NOTE_COLORS = ["none", "gold", "green", "blue", "pink", "teal", "red"] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];
export const NOTE_COLOR_LABEL: Record<NoteColor, string> = { none: "No colour", gold: "Yellow", green: "Green", blue: "Blue", pink: "Pink", teal: "Teal", red: "Red" };

/** Reminder repeat rules (ME-04), evaluated in the owner's own time zone. */
export const REPEAT_RULES = ["none", "daily", "weekdays", "weekly", "monthly"] as const;
export type RepeatRule = (typeof REPEAT_RULES)[number];
export const REPEAT_LABEL: Record<RepeatRule, string> = { none: "Once", daily: "Every day", weekdays: "Every weekday", weekly: "Every week", monthly: "Every month" };

export const REMINDER_STATUSES = ["scheduled", "fired", "done"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

/** "Remind me later" choices (ME-04's snooze). The word "snooze" is not used on screen (DIRECTION-V3 §10). */
export const LATER_CHOICES = ["10m", "1h", "tomorrow"] as const;
export type LaterChoice = (typeof LATER_CHOICES)[number];
export const LATER_LABEL: Record<LaterChoice, string> = { "10m": "In 10 minutes", "1h": "In 1 hour", tomorrow: "Tomorrow at 9:00 AM" };

/** The notification type a reminder arrives as (toast, bell, desktop/Web Push, extension badge). */
export const REMINDER_NOTIFICATION_TYPE = "myspace.reminder";
/** Notification category of every My space notification: hidden from anyone viewing as the owner. */
export const PRIVATE_NOTIFICATION_CATEGORY = "personal";

/** The one line that explains how My space to-dos differ from Action items (shown in the UI). */
export const TODO_VS_ACTION_ITEMS =
  "Only you can see these to-dos. Work your team should see belongs in Action items: use “Move to Action items”.";

export const LIMITS = {
  title: 300,
  todoNotes: 5000,
  checklistItems: 50,
  checklistText: 200,
  noteTitle: 200,
  noteBodyChars: 100_000,
  tags: 10,
  tag: 30,
  reminderTitle: 300,
} as const;

export const MYSPACE_HREF = "/me";
export const myspaceHref = (tab: "todos" | "notes" | "reminders", params: Record<string, string> = {}) => {
  const qs = new URLSearchParams({ tab, ...params }).toString();
  return `${MYSPACE_HREF}?${qs}`;
};
