/**
 * The keyboard shortcut registry (KEY-01): every action that has, or can have, a shortcut.
 * CLIENT-SAFE and data only (no icons, no module imports) so the always-loaded shell, the
 * server-side validator and the tests all read the same list.
 *
 * Rules that keep shortcuts a faster route and never the only route:
 * - Every action here is also a button, a menu item or a command bar entry.
 * - Ids are stable forever: saved overrides refer to them.
 * - Families: G then … goes somewhere, C then … creates, S then … sets status or time.
 * - Money and irreversible actions never get a single key. Approve and Reject only MOVE to the
 *   button or comment box; the person still confirms.
 * - Defaults never use browser or system keys, Alt on its own, or Ctrl+Alt (tested).
 */
import type { Permission } from "../authz/permissions";
import type { Platform } from "./keys";

export const SHORTCUT_GROUPS = ["General", "Go to", "Create", "Status and time", "In a list", "On this page"] as const;
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

/** global: anywhere outside text fields. list: only while focus is inside a list or table. */
export type ShortcutScope = "global" | "list";

export type ShortcutCommand = "palette" | "shortcuts" | "search" | "theme" | "sidebar";

export type ShortcutHandler =
  /** Built into the app frame (command bar, this sheet, theme, sidebar, page search). */
  | { kind: "command"; command: ShortcutCommand }
  /** Go to a page. */
  | { kind: "href"; href: string }
  /** Run the command bar action with this id (same toast, same refresh). `mutates`: it changes data. */
  | { kind: "palette"; paletteId: string; mutates?: boolean }
  /** Sent to the focused list or table (`data-shortcut-scope="list"`). */
  | { kind: "scoped" }
  /** Handled by the page that is open (`useShortcutHandler`); does nothing elsewhere. */
  | { kind: "local" };

export interface ShortcutAction {
  id: string;
  /** Plain English, verb first. */
  label: string;
  /** One extra sentence when the label is not enough. */
  description?: string;
  group: ShortcutGroup;
  /** Default bindings in the portable text form ("Mod+K", "G T"). Empty = no default. */
  defaults: string[];
  /** Platform-specific defaults that replace `defaults` on that platform. */
  platformDefaults?: Partial<Record<Platform, string[]>>;
  scope: ShortcutScope;
  handler: ShortcutHandler;
  /** Shown and active only for people holding ANY of these. */
  permission?: Permission | Permission[];
  /** Also works while typing in a field (only modifier shortcuts such as ⌘K). */
  allowInInputs?: boolean;
  /** Also works inside an open dialog. */
  allowInDialogs?: boolean;
  /** Holding the key repeats it (moving through a list). */
  allowRepeat?: boolean;
  /** Extra search words for Settings and the shortcuts sheet. */
  keywords?: string[];
  /** Path prefixes where this belongs to "this page" in the shortcuts sheet. */
  pages?: string[];
}

const nav = (id: string, label: string, href: string, keys: string[], permission?: Permission | Permission[], keywords?: string[]): ShortcutAction => ({
  id: `nav.${id}`,
  label,
  group: "Go to",
  defaults: keys,
  scope: "global",
  handler: { kind: "href", href },
  permission,
  keywords,
});

export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  // General
  { id: "general.palette", label: "Search or run a command", group: "General", defaults: ["Mod+K"], scope: "global", handler: { kind: "command", command: "palette" }, allowInInputs: true, allowInDialogs: true, keywords: ["command bar", "find", "search"] },
  { id: "general.shortcuts", label: "Show keyboard shortcuts", group: "General", defaults: ["?", "Mod+/"], scope: "global", handler: { kind: "command", command: "shortcuts" }, keywords: ["help", "keys", "cheat sheet"] },
  { id: "general.search", label: "Search this page", description: "Moves to the page’s search or filter box. Opens the command bar when the page has none.", group: "General", defaults: ["/"], scope: "global", handler: { kind: "command", command: "search" }, keywords: ["filter", "find"] },
  { id: "general.theme", label: "Switch between light and dark", group: "General", defaults: ["Shift+D"], scope: "global", handler: { kind: "command", command: "theme" }, keywords: ["dark mode", "night", "theme", "appearance"] },
  { id: "general.sidebar", label: "Show or hide the sidebar", group: "General", defaults: ["Mod+B"], scope: "global", handler: { kind: "command", command: "sidebar" }, keywords: ["menu", "navigation", "collapse"] },

  // Go to (G then …)
  // G then H for Home (the page is called Home); G then D stays as a second key so old habits still work.
  nav("dashboard", "Go to Home", "/dashboard", ["G H", "G D"], undefined, ["home", "dashboard", "today"]),
  nav("inbox", "Go to Inbox", "/inbox", ["G I"], undefined, ["needs you", "requests", "mentions"]),
  nav("attendance", "Go to Attendance", "/attendance", ["G A"], "attendance.self", ["clock"]),
  nav("timesheets", "Go to Timesheets", "/timesheets", [], ["attendance.self", "attendance.team.read"], ["hours"]),
  nav("tasks", "Go to My work", "/tasks", ["G T"], "tasks.self", ["tasks", "todo", "action items"]),
  nav("eod", "Go to EOD reports", "/eod", ["G E"], ["eod.self", "eod.team.read"], ["end of day", "report"]),
  nav("leave", "Go to Leave", "/leave", ["G L"], "leave.self", ["holiday", "vacation", "time off"]),
  nav("leave-calendar", "Go to Leave calendar", "/leave/calendar", [], "leave.self", ["who is off"]),
  nav("salary", "Go to My salary", "/my/salary", ["G P"], "salary.self", ["pay", "slip", "payslip"]),
  nav("chat", "Go to Chat", "/chat", ["G C"], undefined, ["messages"]),
  nav("myspace", "Go to My space", "/me", ["G S"], undefined, ["notes", "personal", "private", "to-do", "reminders"]),
  nav("approvals", "Go to Approvals", "/approvals", ["G R"], undefined, ["requests", "approve"]),
  nav("notifications", "Go to Notifications", "/notifications", ["G N"], undefined, ["bell", "inbox"]),
  nav("directory", "Find a colleague (Directory)", "/directory", ["G F"], "people.read", ["people", "contacts"]),
  nav("payroll", "Go to Payroll", "/payroll", [], ["payroll.prepare", "payroll.approve", "payroll.disburse", "payroll.publish", "compensation.view"], ["salary", "remittance"]),
  nav("finance", "Go to Finance", "/finance", ["G B"], ["finance.view", "expenses.manage"], ["books", "expenses"]),
  nav("profile", "Go to My profile", "/profile", [], undefined, ["me", "account"]),
  nav("shortcut-settings", "Change keyboard shortcuts", "/settings/shortcuts", [], undefined, ["keys", "customise", "customize"]),

  // Create (C then …)
  { id: "create.task", label: "New action item", group: "Create", defaults: ["C T"], scope: "global", handler: { kind: "palette", paletteId: "tasks.new" }, permission: "tasks.self", keywords: ["task", "todo"] },
  { id: "create.leave", label: "Request leave", group: "Create", defaults: ["C L"], scope: "global", handler: { kind: "palette", paletteId: "leave.request" }, permission: "leave.self", keywords: ["holiday", "vacation", "time off", "sick"] },
  { id: "create.eod", label: "Write today’s EOD report", group: "Create", defaults: ["C E"], scope: "global", handler: { kind: "palette", paletteId: "eod.submit" }, permission: "eod.self", keywords: ["end of day", "daily report", "submit"] },
  { id: "create.message", label: "Message a colleague", group: "Create", defaults: ["C M"], scope: "global", handler: { kind: "palette", paletteId: "chat.new-dm" }, keywords: ["chat", "dm", "direct message"] },
  { id: "create.todo", label: "New private to-do", description: "Adds a to-do to My space. Only you can see it.", group: "Create", defaults: ["C D"], scope: "global", handler: { kind: "palette", paletteId: "myspace.new-todo" }, keywords: ["my space", "personal", "todo", "to-do"] },
  { id: "create.note", label: "New note", description: "Opens a new note in My space. Only you can see it.", group: "Create", defaults: ["C N"], scope: "global", handler: { kind: "palette", paletteId: "myspace.new-note" }, keywords: ["my space", "notepad", "write"] },
  { id: "create.reminder", label: "Remind me…", description: "Sets a reminder for yourself, like “tomorrow 3pm” or “every Monday 9am”.", group: "Create", defaults: ["C R"], scope: "global", handler: { kind: "palette", paletteId: "myspace.remind-me" }, keywords: ["my space", "reminder", "alarm", "remind"] },
  { id: "create.expense", label: "Record an expense", group: "Create", defaults: [], scope: "global", handler: { kind: "palette", paletteId: "finance.record-expense" }, permission: "expenses.manage", keywords: ["receipt", "spend"] },

  // Status and time (S then …)
  { id: "time.clock-in", label: "Clock in", group: "Status and time", defaults: ["S I"], scope: "global", handler: { kind: "palette", paletteId: "attendance.clock-in", mutates: true }, permission: "attendance.self", keywords: ["start day", "check in"] },
  { id: "time.clock-out", label: "Clock out", group: "Status and time", defaults: ["S O"], scope: "global", handler: { kind: "palette", paletteId: "attendance.clock-out", mutates: true }, permission: "attendance.self", keywords: ["end day", "check out"] },
  { id: "time.break", label: "Start a break", group: "Status and time", defaults: ["S B"], scope: "global", handler: { kind: "palette", paletteId: "attendance.break", mutates: true }, permission: "attendance.self", keywords: ["tea", "pause"] },
  { id: "time.lunch", label: "Start lunch", group: "Status and time", defaults: ["S L"], scope: "global", handler: { kind: "palette", paletteId: "attendance.lunch", mutates: true }, permission: "attendance.self" },
  { id: "time.prayer", label: "Start a prayer break", group: "Status and time", defaults: ["S P"], scope: "global", handler: { kind: "palette", paletteId: "attendance.prayer", mutates: true }, permission: "attendance.self", keywords: ["namaz", "salah"] },
  { id: "time.end-break", label: "End my break", group: "Status and time", defaults: ["S E"], scope: "global", handler: { kind: "palette", paletteId: "attendance.end-break", mutates: true }, permission: "attendance.self", keywords: ["back", "resume"] },
  { id: "status.available", label: "Set status: Available", group: "Status and time", defaults: ["S A"], scope: "global", handler: { kind: "palette", paletteId: "presence.available", mutates: true }, permission: "presence.self", keywords: ["online", "free"] },
  { id: "status.meeting", label: "Set status: In a meeting", group: "Status and time", defaults: ["S M"], scope: "global", handler: { kind: "palette", paletteId: "presence.meeting", mutates: true }, permission: "presence.self", keywords: ["busy", "call"] },
  { id: "status.focus", label: "Set status: Focus (do not disturb)", group: "Status and time", defaults: ["S F"], scope: "global", handler: { kind: "palette", paletteId: "presence.focus", mutates: true }, permission: "presence.self", keywords: ["dnd", "deep work"] },
  { id: "status.clear", label: "Clear my status", group: "Status and time", defaults: ["S X"], scope: "global", handler: { kind: "palette", paletteId: "presence.clear", mutates: true }, permission: "presence.self" },
  { id: "notifications.read-all", label: "Mark all notifications read", group: "Status and time", defaults: [], scope: "global", handler: { kind: "palette", paletteId: "notifications.read-all", mutates: true }, keywords: ["clear", "bell"] },

  // In a list (only while a list or table has focus)
  { id: "list.next", label: "Move to the next row", group: "In a list", defaults: ["J", "ArrowDown"], scope: "list", handler: { kind: "scoped" }, allowRepeat: true, keywords: ["down", "table"] },
  { id: "list.previous", label: "Move to the previous row", group: "In a list", defaults: ["K", "ArrowUp"], scope: "list", handler: { kind: "scoped" }, allowRepeat: true, keywords: ["up", "table"] },
  { id: "list.open", label: "Open the selected row", group: "In a list", defaults: ["Enter"], scope: "list", handler: { kind: "scoped" }, keywords: ["table"] },
  { id: "list.toggle-done", label: "Mark the selected item done or not done", group: "In a list", defaults: ["X"], scope: "list", handler: { kind: "scoped" }, pages: ["/tasks", "/me"], keywords: ["complete", "finish", "task", "to-do"] },

  // On this page (the open page handles them)
  { id: "myspace.quick-add", label: "Add to this My space list", description: "Moves to the box at the top of To-dos or Reminders, or starts a new note.", group: "On this page", defaults: ["Q"], scope: "global", handler: { kind: "local" }, pages: ["/me"], keywords: ["new", "todo", "note", "reminder"] },
  { id: "myspace.search-notes", label: "Search your notes", group: "On this page", defaults: [], scope: "global", handler: { kind: "local" }, pages: ["/me"], keywords: ["find", "note"] },
  { id: "tasks.quick-add", label: "Add an action item here", group: "On this page", defaults: ["N"], scope: "global", handler: { kind: "local" }, pages: ["/tasks"], permission: "tasks.self", keywords: ["new", "task"] },
  {
    id: "approvals.approve",
    label: "Approve the open request",
    description: "Moves to the Approve button. Press Enter to confirm.",
    group: "On this page",
    defaults: ["A"],
    scope: "global",
    handler: { kind: "local" },
    // The request opens in a side sheet on smaller screens.
    allowInDialogs: true,
    pages: ["/approvals"],
    keywords: ["approve", "accept", "yes"],
  },
  {
    id: "approvals.reject",
    label: "Reject the open request",
    description: "Moves to the comment box. Write the reason, then press Reject.",
    group: "On this page",
    defaults: ["D"],
    scope: "global",
    handler: { kind: "local" },
    allowInDialogs: true,
    pages: ["/approvals"],
    keywords: ["decline", "reject", "no"],
  },
];

export const SHORTCUT_ACTION_IDS = new Set(SHORTCUT_ACTIONS.map((a) => a.id));
export const shortcutAction = (id: string) => SHORTCUT_ACTIONS.find((a) => a.id === id);

/** Default bindings for one action on one platform. */
export function defaultBindings(a: ShortcutAction, platform: Platform): string[] {
  return a.platformDefaults?.[platform] ?? a.defaults;
}

/** Can this person use this action? (Same rule as the sidebar and the command bar.) */
export function actionAllowed(a: Pick<ShortcutAction, "permission" | "handler">, permissions: ReadonlySet<string>, readOnly = false): boolean {
  if (readOnly && a.handler.kind === "palette" && a.handler.mutates) return false;
  if (!a.permission) return true;
  const req = Array.isArray(a.permission) ? a.permission : [a.permission];
  return req.some((p) => permissions.has(p));
}

/** The word shown after the first key of a sequence ("G then …" = Go to). */
export const LEADER_TITLES: Record<string, string> = { G: "Go to", C: "Create", S: "Status and time" };

/**
 * Keys that are part of the app and cannot be changed: shown in the shortcuts sheet so people
 * know them, never in the recorder. Bindings use the same text form, so they show per platform.
 */
export const BUILT_IN_KEYS: { area: string; rows: { bindings: string[]; label: string }[] }[] = [
  {
    area: "Everywhere",
    rows: [
      { bindings: ["Escape"], label: "Close a dialog, menu or the command bar" },
      { bindings: ["Tab"], label: "Move to the next button or field" },
      { bindings: ["Mod+Enter"], label: "Send the form you are writing (EOD report, new action item)" },
    ],
  },
  {
    area: "Chat",
    rows: [
      { bindings: ["Enter"], label: "Send the message" },
      { bindings: ["Shift+Enter"], label: "New line" },
      { bindings: ["@"], label: "Mention a colleague" },
    ],
  },
  {
    area: "Org chart",
    rows: [
      { bindings: ["ArrowUp", "ArrowDown"], label: "Move between people" },
      { bindings: ["ArrowRight", "ArrowLeft"], label: "Open or close a branch" },
    ],
  },
];
