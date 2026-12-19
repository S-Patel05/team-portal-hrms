/**
 * the Chrome extension: the browser-extension API contract, version 1 (EXT-01..10).
 *
 * CLIENT-SAFE and dependency-light: this file imports `zod` only, so the extension package can
 * import it directly (or copy it) and get the same request/response types the portal enforces.
 * The portal's router (`src/modules/ext-api/router.ts`) is driven by `EXT_ROUTES` below: every
 * request is validated with the route's `query` / `body` schema and every response is parsed
 * with its `response` schema, which is the allowlist of fields that may leave the server.
 *
 * Rules every response follows (EXT-10, BUILD-CONTRACT §9):
 *  - People are shown by WORK name only ("Ravi M"); legal names never appear.
 *  - No pricing, salary, compensation or payroll data is ever included.
 *  - Instants are ISO 8601 UTC strings; work dates are "YYYY-MM-DD" in the person's work zone.
 *  - `href` values are portal paths ("/tasks/…"): open them as `<portal origin><href>`.
 *  - Labels ("Clocked in", "Annual leave", "Due today") are plain English, the same words as the
 *    portal, so the extension never invents its own vocabulary.
 *
 * Authentication:
 *  1. The extension opens `<portal>/connect/extension?extension_id&challenge&state[&device]`
 *     (`extConnectQuery`). The person, signed in with Google, clicks Connect.
 *  2. The page sends `{ type: "kw.connect", code, state }` to the extension with
 *     `chrome.runtime.sendMessage(extension_id, …)` (`extConnectMessage`).
 *  3. The extension swaps the code and its PKCE verifier at `POST /token`
 *     (`grant_type: "authorization_code"`) for a 15-minute access token and a rotating
 *     refresh token. Refresh with `grant_type: "refresh_token"`; every refresh returns a NEW
 *     refresh token and the old one stops working. Presenting a used refresh token again
 *     disconnects the browser (reuse detection), so refreshes must be single-flight.
 *  4. Every other call sends `Authorization: Bearer kwx_at_…`. Cookies are ignored: use
 *     `credentials: "omit"`.
 */
import { z } from "zod";

export const EXT_API_VERSION = "v1" as const;
export const EXT_API_BASE_PATH = "/api/ext/v1" as const;
/** The portal page the extension opens to connect. */
export const EXT_CONNECT_PATH = "/connect/extension" as const;

// ------------------------------------------------------------------ scopes

/**
 * What a connected browser may do. Each scope maps server-side to a few "self" permissions and
 * is intersected with what the person may do in the portal, so a scope never adds a right.
 * Pricing, compensation, payroll, people management, impersonation, vault and settings are not
 * reachable through any scope, whatever the person's role.
 */
export const EXT_SCOPES = ["attendance", "presence", "tasks", "leave", "approvals", "notifications", "eod", "chat", "myspace"] as const;
export const extScope = z.enum(EXT_SCOPES);
export type ExtScope = z.infer<typeof extScope>;

/** What each scope lets the extension do, in plain words (shown on the Connect page and in Connected devices). */
export const EXT_SCOPE_DESCRIPTIONS: Record<ExtScope, string> = {
  attendance: "Clock you in and out, and start or end a break",
  presence: "See and change your status",
  tasks: "See your action items, add new ones and mark them done",
  leave: "See your leave balances, request leave and cancel a request",
  approvals: "Approve or reject leave and attendance requests that wait for you",
  notifications: "Show your notifications and mark them as read",
  eod: "Fill in and send your end-of-day report",
  chat: "Show how many chat messages you have not read",
  myspace: "See and add your private to-dos, notes and reminders (only you can see them)",
};

// ------------------------------------------------------------------ tokens and lifetimes

export const EXT_TOKEN_PREFIX = { access: "kwx_at_", refresh: "kwx_rt_", code: "kwx_ac_" } as const;

/**
 * The id every DEVELOPMENT build of the extension gets (its manifest `key` is committed and
 * public, see extension/build/flavor.ts). Anyone can load an unpacked extension with that key and
 * so claim this id: a production portal refuses to start with it in EXTENSION_IDS unless
 * EXT_ALLOW_DEV_ID=1 (src/platform/env.ts). The id and Origin checks route requests; they do not
 * prove which extension is calling. PKCE, the state and the person's click on Connect do.
 */
export const EXT_DEV_EXTENSION_ID = "gdmfoeiepoeihbmojfjppemjcgnhfdpa";

export const EXT_LIFETIMES = {
  /** Access tokens: short-lived, opaque, checked against the database on every call. */
  accessTokenSeconds: 15 * 60,
  /** Refresh tokens: each one is valid this long after it is issued (so 30 days idle). */
  refreshTokenSeconds: 30 * 24 * 60 * 60,
  /** A connection (grant) ends this long after Connect, however active: connect again. */
  grantMaxAgeSeconds: 90 * 24 * 60 * 60,
  /** The one-time code the Connect page hands to the extension. */
  connectCodeSeconds: 60,
} as const;

// ------------------------------------------------------------------ shared field schemas

/** Chrome extension ids are 32 characters a–p. */
export const chromeExtensionId = z.string().regex(/^[a-p]{32}$/, "Not a Chrome extension id");
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Use a valid date");
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");
const uuid = z.string().uuid();
const instant = z.iso.datetime({ offset: true });
const portalPath = z.string().startsWith("/");

// ------------------------------------------------------------------ errors

export const EXT_ERROR_CODES = [
  "invalid_request",
  "validation",
  "unauthenticated",
  "invalid_token",
  "token_expired",
  "grant_revoked",
  "account_inactive",
  "invalid_grant",
  "insufficient_scope",
  "forbidden",
  "not_found",
  "method_not_allowed",
  "conflict",
  "domain",
  "rate_limited",
  "origin_not_allowed",
  "internal",
] as const;
export type ExtErrorCode = (typeof EXT_ERROR_CODES)[number];

/**
 * Every error has this shape. What to do with each code:
 *  - token_expired / invalid_token (401): refresh once (single-flight), then retry once.
 *  - grant_revoked (401): this browser was disconnected (by the person, an admin, deactivation or
 *    refresh-token reuse). Show "Connect again"; do not retry.
 *  - account_inactive (401): the person's portal account is deactivated. Show it; do not retry.
 *  - invalid_grant (400, /token only): the code or refresh token is no longer valid: connect again.
 *  - insufficient_scope / forbidden (403): hide the action; the person may not do it.
 *  - validation (422): show `fieldErrors` next to the fields. domain / conflict: show `message`.
 *  - rate_limited (429): wait `retryAfterSeconds`.
 */
export const extErrorResponse = z.object({
  error: z.object({
    code: z.enum(EXT_ERROR_CODES),
    message: z.string(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
    retryAfterSeconds: z.number().int().optional(),
  }),
});
export type ExtErrorResponse = z.infer<typeof extErrorResponse>;

// ------------------------------------------------------------------ connect (portal page ⇄ extension)

/** Query string the extension opens the Connect page with. */
export const extConnectQuery = z.object({
  extension_id: chromeExtensionId,
  /** base64url(SHA-256(code_verifier)), 43 characters (PKCE S256). */
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Not a PKCE S256 challenge"),
  challenge_method: z.literal("S256").default("S256"),
  /** Opaque value the extension checks when the code comes back. */
  state: z.string().regex(/^[A-Za-z0-9._~-]{8,128}$/, "Not a valid state"),
  /** Optional label such as "Chrome on Windows"; the server derives one when absent. */
  device: z.string().max(80).optional(),
  /** Space-separated scopes; all scopes when absent. */
  scope: z.string().max(200).optional(),
});
export type ExtConnectQuery = z.infer<typeof extConnectQuery>;

/** Message the Connect page sends to the extension (`chrome.runtime.sendMessage(extension_id, …)`). */
export const extConnectMessage = z.object({ type: z.literal("kw.connect"), code: z.string().startsWith(EXT_TOKEN_PREFIX.code), state: z.string() });
/** Sent when the person presses Cancel on the Connect page. */
export const extConnectCancelledMessage = z.object({
  type: z.literal("kw.connect.cancelled"),
  state: z.string(),
  /** Set when the Connect page could not offer Connect at all (a problem screen): shown in the extension. */
  reason: z.string().max(300).optional(),
});
/** What the extension answers to `kw.connect` (optional; the page also checks with the server). */
export const extConnectReply = z.object({ ok: z.boolean(), error: z.string().optional() });

// ------------------------------------------------------------------ /token, /token/revoke

export const tokenRequest = z.discriminatedUnion("grant_type", [
  z.object({
    grant_type: z.literal("authorization_code"),
    code: z.string().startsWith(EXT_TOKEN_PREFIX.code).max(200),
    /** RFC 7636: 43–128 characters of A–Z a–z 0–9 - . _ ~ */
    code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/, "Not a PKCE verifier"),
  }),
  z.object({
    grant_type: z.literal("refresh_token"),
    refresh_token: z.string().startsWith(EXT_TOKEN_PREFIX.refresh).max(200),
  }),
]);
export type TokenRequest = z.input<typeof tokenRequest>;

export const tokenResponse = z.object({
  token_type: z.literal("Bearer"),
  access_token: z.string(),
  /** Seconds until the access token expires. */
  expires_in: z.number().int(),
  refresh_token: z.string(),
  /** Seconds until this refresh token expires (never past the connection's own end). */
  refresh_expires_in: z.number().int(),
  /** Space-separated scopes granted. */
  scope: z.string(),
  grant_id: uuid,
});
export type TokenResponse = z.infer<typeof tokenResponse>;

/** Disconnect this browser: send either token. Always answers `{ ok: true }`. */
export const revokeRequest = z.object({ token: z.string().max(200) });
export const okResponse = z.object({ ok: z.literal(true) });

// ------------------------------------------------------------------ /me

export const meResponse = z.object({
  employeeId: uuid,
  /** Work name ("Ravi M"). */
  name: z.string(),
  /** First word of the work name, for greetings ("Hi Ravi"). */
  firstName: z.string(),
  initials: z.string(),
  /** Work email. */
  email: z.string(),
  roleLabel: z.string(),
  timezone: z.string(),
  /** "EST", "IST"… */
  timezoneAbbr: z.string(),
  /** The theme chosen in the portal; null = never chosen (follow the system). */
  theme: z.enum(["light", "dark", "system"]).nullable(),
  /** What to show: each flag is the scope AND the person's own permission. */
  can: z.object({
    clock: z.boolean(),
    status: z.boolean(),
    tasks: z.boolean(),
    leave: z.boolean(),
    approve: z.boolean(),
    notifications: z.boolean(),
    eod: z.boolean(),
    chat: z.boolean(),
    /** My space (private to-dos, notes, reminders). Older portals leave it out: treat as false. */
    myspace: z.boolean().default(false),
  }),
  scopes: z.array(extScope),
  device: z.object({ grantId: uuid, label: z.string(), connectedAt: instant }),
});
export type MeResponse = z.infer<typeof meResponse>;

// ------------------------------------------------------------------ presence status

export const PRESENCE_STATUS_VALUES = ["available", "away", "in_meeting", "on_break", "lunch", "prayer", "focus", "off", "on_leave", "offline"] as const;
export const SETTABLE_STATUS_VALUES = ["available", "away", "in_meeting", "on_break", "lunch", "prayer", "focus", "off"] as const;
export const STATUS_EXPIRY_VALUES = ["30m", "1h", "2h", "4h", "until_time", "tomorrow", "never"] as const;

export const statusView = z.object({
  status: z.enum(PRESENCE_STATUS_VALUES),
  label: z.string(),
  /** Colour family: available = green, busy = red, away = amber, offline = grey. */
  tone: z.enum(["available", "busy", "away", "offline"]),
  message: z.string().nullable(),
  expiresAt: instant.nullable(),
  /** "until 3:00 PM", "for 25 more min", "until tomorrow"; null when it does not expire. */
  expiresText: z.string().nullable(),
  /** Who set it: you, the clock (clocking in/out, breaks), approved leave, or the system. */
  setBy: z.enum(["you", "clock", "leave", "system"]),
  since: instant.nullable(),
});
export type StatusView = z.infer<typeof statusView>;

export const statusResponse = z.object({
  current: statusView,
  options: z.array(z.object({ value: z.enum(SETTABLE_STATUS_VALUES), label: z.string(), hint: z.string(), tone: z.enum(["available", "busy", "away", "offline"]) })),
  expiryOptions: z.array(z.object({ value: z.enum(STATUS_EXPIRY_VALUES), label: z.string() })),
});
export type StatusResponse = z.infer<typeof statusResponse>;

export const setStatusRequest = z.object({
  status: z.enum(SETTABLE_STATUS_VALUES),
  message: z.string().trim().max(100, "Keep it under 100 characters").nullish(),
  expiry: z.enum(STATUS_EXPIRY_VALUES).default("never"),
  /** Required when expiry is "until_time" (24-hour HH:mm in the person's zone). */
  untilTime: hhmm.nullish(),
});
export type SetStatusRequest = z.input<typeof setStatusRequest>;

// ------------------------------------------------------------------ attendance (clock)

export const workMode = z.enum(["office", "remote"]);
export const breakKind = z.enum(["break", "lunch", "prayer"]);

export const clockView = z.object({
  state: z.enum(["out", "in", "on_break"]),
  /** "You are clocked in", "You are on a prayer break", "You are clocked out". */
  stateText: z.string(),
  workDate: isoDate,
  timezone: z.string(),
  session: z
    .object({
      id: uuid,
      clockInAt: instant,
      workMode,
      /** Break minutes taken in this session so far. */
      breakMinutes: z.number().int(),
    })
    .nullable(),
  openBreak: z.object({ kind: breakKind, startedAt: instant }).nullable(),
  /** Worked minutes on this work date, including the open session up to now (breaks excluded). */
  workedMinutesToday: z.number().int(),
  breakMinutesToday: z.number().int(),
  shift: z.object({ name: z.string(), start: instant, end: instant, isShiftDay: z.boolean() }).nullable(),
  defaultMode: workMode,
  /** Missing clock-outs and pending corrections to sort out in the portal. */
  needsAttention: z.object({ incomplete: z.number().int(), pendingCorrections: z.number().int(), href: portalPath }),
  serverTime: instant,
});
export type ClockView = z.infer<typeof clockView>;

export const clockInRequest = z.object({ mode: workMode.nullish() }).default({});
export const breakStartRequest = z.object({ kind: breakKind.default("break") }).default({ kind: "break" });
export const clockResultResponse = z.object({
  clock: clockView,
  /** The attendance session this action opened, changed or closed. */
  sessionId: uuid.nullable(),
  /** One plain sentence for a toast. */
  message: z.string(),
  /** True when nothing changed (already clocked in / out, already on that break). */
  unchanged: z.boolean(),
});
export type ClockResultResponse = z.infer<typeof clockResultResponse>;

// ------------------------------------------------------------------ action items (tasks)

export const TASK_STATUS_VALUES = ["todo", "in_progress", "blocked", "done"] as const;
export const TASK_PRIORITY_VALUES = ["low", "medium", "high", "urgent"] as const;

export const taskView = z.object({
  id: uuid,
  title: z.string(),
  status: z.enum(TASK_STATUS_VALUES),
  statusLabel: z.string(),
  priority: z.enum(TASK_PRIORITY_VALUES),
  priorityLabel: z.string(),
  dueDate: isoDate.nullable(),
  /** "Due today", "Due tomorrow", "Due Fri 5 Dec", "Overdue by 2 days"; null without a due date. */
  dueText: z.string().nullable(),
  overdue: z.boolean(),
  /** True for items only you can see. */
  isPersonal: z.boolean(),
  /** Work name of whoever assigned it to you; null when you created it. */
  assignedBy: z.string().nullable(),
  /** Team name when it is assigned to a team. */
  team: z.string().nullable(),
  canComplete: z.boolean(),
  href: portalPath,
  updatedAt: instant,
});
export type TaskView = z.infer<typeof taskView>;

export const tasksQuery = z.object({
  due: z.enum(["any", "today", "overdue", "week", "none"]).default("any"),
  status: z.enum(["open", "done"]).default("open"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const tasksResponse = z.object({
  items: z.array(taskView),
  counts: z.object({ open: z.number().int(), overdue: z.number().int(), dueToday: z.number().int() }),
});
export type TasksResponse = z.infer<typeof tasksResponse>;

export const createTaskRequest = z.object({
  title: z.string().trim().min(1, "Give the item a title").max(200, "Keep the title under 200 characters"),
  dueDate: isoDate.nullish(),
  priority: z.enum(TASK_PRIORITY_VALUES).default("medium"),
  note: z.string().trim().max(2000).nullish(),
});
export type CreateTaskRequest = z.input<typeof createTaskRequest>;

/** Save a web page as an action item (context menu / shortcut). Only http(s) pages. */
export const captureTaskRequest = z.object({
  url: z
    .string()
    .trim()
    .max(2000)
    .url("Not a web address")
    .refine((u) => /^https?:\/\//i.test(u), "Only web pages (http or https) can be saved"),
  /** The page title, or the person's edited title. Long titles are shortened to 200 characters. */
  title: z.string().trim().min(1, "Give the item a title").max(500),
  /** Text the person selected on the page, if any. */
  selection: z.string().trim().max(2000).nullish(),
  dueDate: isoDate.nullish(),
  priority: z.enum(TASK_PRIORITY_VALUES).default("medium"),
  note: z.string().trim().max(2000).nullish(),
});
export type CaptureTaskRequest = z.input<typeof captureTaskRequest>;

export const taskResultResponse = z.object({ task: taskView, message: z.string() });
export type TaskResultResponse = z.infer<typeof taskResultResponse>;

// ------------------------------------------------------------------ leave

export const dayPortion = z.enum(["full", "first_half", "second_half"]);
export const LEAVE_STATUS_VALUES = ["pending", "approved", "rejected", "cancelled"] as const;

export const leaveBalanceView = z.object({
  leaveTypeId: uuid,
  code: z.string(),
  name: z.string(),
  /** Hex colour of the leave type (always shown with its name). */
  color: z.string(),
  paid: z.boolean(),
  unlimited: z.boolean(),
  /** Days you can still book (pending requests already held). Half days are 0.5. */
  availableDays: z.number(),
  pendingDays: z.number(),
  usedDays: z.number(),
  /** Days a year for this type (0 when unlimited or not accrued). */
  entitlementDays: z.number(),
  halfDayAllowed: z.boolean(),
  minNoticeDays: z.number().int(),
  /** A supporting document is needed above this many days; null = never, 0 = always. */
  documentNeededAboveDays: z.number().nullable(),
});
export const leaveBalancesResponse = z.object({ year: z.number().int(), items: z.array(leaveBalanceView) });
export type LeaveBalancesResponse = z.infer<typeof leaveBalancesResponse>;

export const leaveRequestView = z.object({
  id: uuid,
  leaveTypeId: uuid,
  leaveTypeName: z.string(),
  color: z.string(),
  startDate: isoDate,
  endDate: isoDate,
  startPortion: dayPortion,
  endPortion: dayPortion,
  /** Working days counted (half days are 0.5). */
  days: z.number(),
  /** "3 Dec 2026", "1 – 3 Dec 2026", "3 Dec 2026 (first half)". */
  periodText: z.string(),
  status: z.enum(LEAVE_STATUS_VALUES),
  statusLabel: z.string(),
  reason: z.string().nullable(),
  submittedAt: instant,
  decidedAt: instant.nullable(),
  canCancel: z.boolean(),
  href: portalPath,
});
export const leaveRequestsResponse = z.object({ items: z.array(leaveRequestView) });
export type LeaveRequestsResponse = z.infer<typeof leaveRequestsResponse>;

/**
 * A leave request. Half a day: one date with `startPortion` "first_half" or "second_half" (for a
 * single day `endPortion` is taken from `startPortion`). Several days may start in the second half
 * of the first day and end in the first half of the last day.
 */
export const leaveRequestInput = z.object({
  leaveTypeId: uuid,
  startDate: isoDate,
  endDate: isoDate,
  startPortion: dayPortion.default("full"),
  endPortion: dayPortion.default("full"),
  reason: z.string().trim().max(1000).nullish(),
});
export type LeaveRequestInput = z.input<typeof leaveRequestInput>;

export const leavePreviewResponse = z.object({
  /** False when a rule blocks the request: show `checks` with level "error". */
  ok: z.boolean(),
  days: z.number(),
  workingDays: z.array(z.object({ date: isoDate, portion: dayPortion })),
  excluded: z.array(z.object({ date: isoDate, reason: z.string(), name: z.string().nullable() })),
  checks: z.array(z.object({ level: z.enum(["error", "warning"]), message: z.string(), field: z.string().optional() })),
  balanceBeforeDays: z.number().nullable(),
  balanceAfterDays: z.number().nullable(),
  unlimited: z.boolean(),
  /** The request needs a document upload, which only the portal supports: open `portalHref`. */
  documentNeeded: z.boolean(),
  portalHref: portalPath,
});
export type LeavePreviewResponse = z.infer<typeof leavePreviewResponse>;

export const leaveCancelRequest = z.object({ reason: z.string().trim().max(500).nullish() }).default({});
export const leaveRequestResultResponse = z.object({ request: leaveRequestView, message: z.string() });

// ------------------------------------------------------------------ approvals

/** Request types the extension can decide. Others (expenses, payroll, documents) stay in the portal. */
export const EXT_APPROVAL_TYPES = ["leave.request", "attendance.correction"] as const;

export const approvalView = z.object({
  id: uuid,
  type: z.enum(EXT_APPROVAL_TYPES),
  typeLabel: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  /** Work name of the person asking. */
  requesterName: z.string(),
  createdAt: instant,
  stepLabel: z.string(),
  /** Set when you decide on someone's behalf (an approval delegation): their work name. */
  onBehalfOfName: z.string().nullable(),
  href: portalPath,
});
export const approvalsResponse = z.object({
  items: z.array(approvalView),
  /** Requests waiting for you that must be decided in the portal (expenses, payroll, documents…). */
  elsewhere: z.object({ count: z.number().int(), href: portalPath }),
});
export type ApprovalsResponse = z.infer<typeof approvalsResponse>;

export const decideApprovalRequest = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    comment: z.string().trim().max(1000).nullish(),
  })
  .refine((v) => v.decision !== "rejected" || Boolean(v.comment && v.comment.length > 0), {
    path: ["comment"],
    message: "Say why you are rejecting it",
  });
export type DecideApprovalRequest = z.input<typeof decideApprovalRequest>;

export const decideApprovalResponse = z.object({
  id: uuid,
  /** "pending" when another approval step follows yours. */
  status: z.enum(["approved", "rejected", "pending"]),
  message: z.string(),
});

// ------------------------------------------------------------------ notifications

export const notificationView = z.object({
  id: uuid,
  type: z.string(),
  category: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  href: portalPath.nullable(),
  createdAt: instant,
  read: z.boolean(),
  /** Work name of who caused it, if anyone. */
  actorName: z.string().nullable(),
});
export const notificationsQuery = z.object({
  filter: z.enum(["all", "unread"]).default("all"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const notificationsResponse = z.object({ items: z.array(notificationView), nextCursor: z.string().nullable(), unread: z.number().int() });
export type NotificationsResponse = z.infer<typeof notificationsResponse>;
export const unreadCountResponse = z.object({ unread: z.number().int() });
export const markNotificationsRequest = z.object({ ids: z.array(uuid).min(1).max(100), read: z.boolean().default(true) });
export const markNotificationsResponse = z.object({ ok: z.literal(true), unread: z.number().int() });

// ------------------------------------------------------------------ end-of-day report

export const EOD_KIND_VALUES = ["done", "in_progress", "blocker", "tomorrow"] as const;
export const eodLine = z.object({
  kind: z.enum(EOD_KIND_VALUES),
  text: z.string().trim().min(1).max(1000, "Keep each line under 1,000 characters"),
  actionItemId: uuid.nullish(),
});

export const eodResponse = z.object({
  workDate: isoDate,
  /** False when the report was reviewed already or the date is too old. */
  editable: z.boolean(),
  isWorkingDay: z.boolean(),
  status: z.enum(["not_started", "draft", "submitted", "reviewed"]),
  submittedAt: instant.nullable(),
  late: z.boolean(),
  /** The saved report's lines (empty when not started). */
  lines: z.array(z.object({ kind: z.enum(EOD_KIND_VALUES), text: z.string(), actionItemId: uuid.nullable() })),
  minutesWorked: z.number().int().nullable(),
  notes: z.string().nullable(),
  /** Suggested lines from today's action items and attendance, like the portal's form. */
  prefill: z
    .object({
      lines: z.array(z.object({ kind: z.enum(EOD_KIND_VALUES), text: z.string(), actionItemId: uuid.nullable(), from: z.string() })),
      minutesWorked: z.number().int().nullable(),
    })
    .nullable(),
  /** Minutes on the clock for this work date. */
  attendanceMinutes: z.number().int().nullable(),
  kindLabels: z.object({ done: z.string(), in_progress: z.string(), blocker: z.string(), tomorrow: z.string() }),
  href: portalPath,
});
export type EodResponse = z.infer<typeof eodResponse>;

export const saveEodRequest = z
  .object({
    workDate: isoDate,
    lines: z.array(eodLine).max(80),
    minutesWorked: z.number().int().min(0).max(1440).nullable(),
    notes: z.string().trim().max(4000).nullish(),
    /** false saves a draft. */
    submit: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (!v.submit) return;
    if (v.minutesWorked === null) ctx.addIssue({ code: "custom", path: ["minutesWorked"], message: "Enter the hours you worked" });
    if (!v.lines.some((l) => l.kind === "done" || l.kind === "in_progress")) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "Add at least one thing you did or are working on" });
    }
  });
export type SaveEodRequest = z.input<typeof saveEodRequest>;
export const saveEodResponse = z.object({ id: uuid, status: z.enum(["draft", "submitted"]), message: z.string() });

// ------------------------------------------------------------------ chat

export const chatUnreadResponse = z.object({
  /** Unread messages in conversations you have not muted (the portal's chat badge). */
  total: z.number().int(),
  conversations: z.array(
    z.object({
      ref: z.string(),
      kind: z.enum(["project", "team", "task", "dm"]),
      /** Project, team or action-item name, or the colleague's work name for a direct message. */
      title: z.string(),
      unread: z.number().int(),
      muted: z.boolean(),
      lastMessageAt: instant.nullable(),
      href: portalPath,
    }),
  ),
});
export type ChatUnreadResponse = z.infer<typeof chatUnreadResponse>;

// ------------------------------------------------------------------ My space (ME-01..05, private)

/**
 * My space: the person's PRIVATE to-dos, notes and reminders. Only the connected person's own items
 * are ever returned; nobody else's space is reachable through any route. Reminders arrive as
 * ordinary notifications (type "myspace.reminder"), so the badge counts them like any other.
 */
export const MY_REPEAT_VALUES = ["none", "daily", "weekdays", "weekly", "monthly"] as const;
export const MY_LATER_VALUES = ["10m", "1h", "tomorrow"] as const;

export const myTodoView = z.object({
  id: uuid,
  title: z.string(),
  priority: z.enum(["normal", "high"]),
  /** "Due today", "Due tomorrow, 3:00 PM", "2 days late"; null without a day. */
  dueText: z.string().nullable(),
  late: z.boolean(),
  /** "1 of 3 steps"; null without steps. */
  stepsText: z.string().nullable(),
  /** "Today, 3:00 PM" when a reminder is set. */
  reminderText: z.string().nullable(),
  done: z.boolean(),
  href: portalPath,
});
export type MyTodoView = z.infer<typeof myTodoView>;

export const myReminderView = z.object({
  id: uuid,
  title: z.string(),
  status: z.enum(["scheduled", "fired", "done"]),
  /** "Today, 3:00 PM" (next time) or, once it went off, when it went off. */
  whenText: z.string(),
  /** "Every weekday"; null when it happens once. */
  repeatText: z.string().nullable(),
  fireAt: instant,
  href: portalPath,
});
export type MyReminderView = z.infer<typeof myReminderView>;

export const mySpaceResponse = z.object({
  /** Open to-dos due today or earlier, in the person's own order. */
  today: z.array(myTodoView),
  counts: z.object({ today: z.number().int(), late: z.number().int(), upcoming: z.number().int(), someday: z.number().int() }),
  /** Next reminders, soonest first. */
  reminders: z.array(myReminderView),
  /** Reminders that went off and are not ticked off yet (offer "Remind me later" and "Done"). */
  wentOff: z.array(myReminderView),
});
export type MySpaceResponse = z.infer<typeof mySpaceResponse>;

/** Read the time in a line of text, for the confirmation chip, before saving. */
export const myParseRequest = z.object({ text: z.string().trim().min(1).max(500) });
export const myParseResponse = z.object({
  when: z
    .object({
      date: isoDate,
      time: hhmm,
      repeat: z.enum(MY_REPEAT_VALUES),
      /** False when 9:00 AM was assumed ("tomorrow"). */
      explicitTime: z.boolean(),
      /** "Tomorrow, 3:00 PM · Every week" in the person's zone. */
      text: z.string(),
      /** The words that were read as the time. */
      matched: z.string(),
    })
    .nullable(),
  /** The text without the time words (the title that will be saved). */
  rest: z.string(),
});
export type MyParseResponse = z.infer<typeof myParseResponse>;

/** Save a line (optionally the current page) as a private to-do, note or reminder. */
export const myCaptureRequest = z.object({
  kind: z.enum(["todo", "note", "reminder"]),
  text: z.string().trim().min(1, "Write something first").max(2000),
  /** The time from the confirmed chip; absent = read it from the text. */
  when: z.object({ date: isoDate, time: hhmm.nullish(), repeat: z.enum(MY_REPEAT_VALUES).default("none") }).nullish(),
  /** True = the person removed the chip: keep every word, no time. */
  ignoreTime: z.boolean().default(false),
  /** The page it was saved from (http or https only). */
  url: z
    .string()
    .trim()
    .max(2000)
    .url("Not a web address")
    .refine((u) => /^https?:\/\//i.test(u), "Only web pages (http or https) can be saved")
    .nullish(),
  /** Text selected on the page: added to a note's body. */
  selection: z.string().trim().max(2000).nullish(),
});
export type MyCaptureRequest = z.input<typeof myCaptureRequest>;
export const myCaptureResponse = z.object({
  kind: z.enum(["todo", "note", "reminder"]),
  id: uuid,
  title: z.string(),
  whenText: z.string().nullable(),
  repeatText: z.string().nullable(),
  href: portalPath,
  message: z.string(),
});
export type MyCaptureResponse = z.infer<typeof myCaptureResponse>;

export const myTodoResultResponse = z.object({ todo: myTodoView, message: z.string() });
export const myLaterRequest = z.object({ choice: z.enum(MY_LATER_VALUES) });
export const myReminderResultResponse = z.object({ reminder: myReminderView, message: z.string() });

// ------------------------------------------------------------------ summary (badge and icon)

/** One call for the toolbar badge and icon (alarms, startup). Sections are null without their scope. */
export const summaryResponse = z.object({
  notificationsUnread: z.number().int().nullable(),
  approvalsWaiting: z.number().int().nullable(),
  chatUnread: z.number().int().nullable(),
  clock: z.object({ state: z.enum(["out", "in", "on_break"]), since: instant.nullable(), workedMinutesToday: z.number().int() }).nullable(),
  status: statusView.nullable(),
  /** Notifications + approvals, capped: "", "5", "99+". */
  badgeText: z.string(),
  /** "Team Portal: clocked in 3 h 12 m · 5 unread" for the icon tooltip. */
  tooltip: z.string(),
  generatedAt: instant,
});
export type SummaryResponse = z.infer<typeof summaryResponse>;

// ------------------------------------------------------------------ realtime (side panel open)

/**
 * GET <base>/stream: Server-Sent Events while the side panel is open. Send the bearer header
 * (use a fetch-based EventSource such as `eventsource` with a custom fetch). Events:
 *  - `ready`: `{ channels, live }` once subscribed.
 *  - `message`: `extStreamMessage`, ids and event types only (e.g. "notification.created",
 *    "notification.read", "approval.updated", "task.changed", "chat.message"): refetch through
 *    the endpoints above. `{ type: "session.revoked" }` on your own channel means this browser was
 *    disconnected or the account ended: stop and show "Connect again".
 * The server re-checks the connection every 30 seconds and ends the stream when it is revoked.
 * A `: ping` comment arrives every 25 seconds. Reconnect with the latest access token.
 */
export const EXT_STREAM_PATH = "/stream" as const;
export const extStreamMessage = z.object({ channel: z.string(), data: z.object({ type: z.string() }).passthrough() });
export type ExtStreamMessage = z.infer<typeof extStreamMessage>;

// ------------------------------------------------------------------ the route table

export type ExtHttpMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface ExtRouteDef {
  method: ExtHttpMethod;
  /** Path under EXT_API_BASE_PATH; ":id" segments are UUIDs. */
  path: string;
  /** "bearer" = `Authorization: Bearer kwx_at_…`; "none" = the token endpoints. */
  auth: "bearer" | "none";
  /** The scope the connection needs (null = any connected browser). */
  scope: ExtScope | null;
  query?: z.ZodType;
  body?: z.ZodType;
  response: z.ZodType;
  /** Changes data: rate-limited as a write and audited like the portal action it mirrors. */
  write: boolean;
  summary: string;
}

function route<const T extends ExtRouteDef>(def: T): T {
  return def;
}

export const EXT_ROUTES = {
  token: route({ method: "POST", path: "/token", auth: "none", scope: null, body: tokenRequest, response: tokenResponse, write: true, summary: "Swap a Connect code (PKCE) or a refresh token for tokens" }),
  revoke: route({ method: "POST", path: "/token/revoke", auth: "none", scope: null, body: revokeRequest, response: okResponse, write: true, summary: "Disconnect this browser" }),

  me: route({ method: "GET", path: "/me", auth: "bearer", scope: null, response: meResponse, write: false, summary: "Who is connected (work name only) and what the extension may show" }),
  summary: route({ method: "GET", path: "/summary", auth: "bearer", scope: null, response: summaryResponse, write: false, summary: "Badge, icon and tooltip state in one call" }),

  statusGet: route({ method: "GET", path: "/status", auth: "bearer", scope: "presence", response: statusResponse, write: false, summary: "Your current status and the choices" }),
  statusSet: route({ method: "PUT", path: "/status", auth: "bearer", scope: "presence", body: setStatusRequest, response: statusResponse, write: true, summary: "Set your status, message and expiry" }),
  statusClear: route({ method: "DELETE", path: "/status", auth: "bearer", scope: "presence", response: statusResponse, write: true, summary: "Clear your status (back to automatic)" }),

  clockGet: route({ method: "GET", path: "/attendance/today", auth: "bearer", scope: "attendance", response: clockView, write: false, summary: "Clock state and today's time" }),
  clockIn: route({ method: "POST", path: "/attendance/clock-in", auth: "bearer", scope: "attendance", body: clockInRequest, response: clockResultResponse, write: true, summary: "Clock in" }),
  clockOut: route({ method: "POST", path: "/attendance/clock-out", auth: "bearer", scope: "attendance", response: clockResultResponse, write: true, summary: "Clock out" }),
  breakStart: route({ method: "POST", path: "/attendance/break/start", auth: "bearer", scope: "attendance", body: breakStartRequest, response: clockResultResponse, write: true, summary: "Start a break" }),
  breakEnd: route({ method: "POST", path: "/attendance/break/end", auth: "bearer", scope: "attendance", response: clockResultResponse, write: true, summary: "End the break" }),

  tasksList: route({ method: "GET", path: "/tasks", auth: "bearer", scope: "tasks", query: tasksQuery, response: tasksResponse, write: false, summary: "Your action items" }),
  taskCreate: route({ method: "POST", path: "/tasks", auth: "bearer", scope: "tasks", body: createTaskRequest, response: taskResultResponse, write: true, summary: "Add an action item for yourself" }),
  taskCapture: route({ method: "POST", path: "/tasks/capture", auth: "bearer", scope: "tasks", body: captureTaskRequest, response: taskResultResponse, write: true, summary: "Save a web page as an action item" }),
  taskComplete: route({ method: "POST", path: "/tasks/:id/complete", auth: "bearer", scope: "tasks", response: taskResultResponse, write: true, summary: "Mark an action item done" }),
  taskReopen: route({ method: "POST", path: "/tasks/:id/reopen", auth: "bearer", scope: "tasks", response: taskResultResponse, write: true, summary: "Undo done: back to To do" }),

  leaveBalances: route({ method: "GET", path: "/leave/balances", auth: "bearer", scope: "leave", response: leaveBalancesResponse, write: false, summary: "Your leave balances this year" }),
  leaveRequests: route({ method: "GET", path: "/leave/requests", auth: "bearer", scope: "leave", response: leaveRequestsResponse, write: false, summary: "Your leave requests this year" }),
  leavePreview: route({ method: "POST", path: "/leave/preview", auth: "bearer", scope: "leave", body: leaveRequestInput, response: leavePreviewResponse, write: false, summary: "Count the days and check the rules before sending" }),
  leaveRequest: route({ method: "POST", path: "/leave/requests", auth: "bearer", scope: "leave", body: leaveRequestInput, response: leaveRequestResultResponse, write: true, summary: "Request leave" }),
  leaveCancel: route({ method: "POST", path: "/leave/requests/:id/cancel", auth: "bearer", scope: "leave", body: leaveCancelRequest, response: leaveRequestResultResponse, write: true, summary: "Cancel a pending (or future approved) request" }),

  approvalsList: route({ method: "GET", path: "/approvals", auth: "bearer", scope: "approvals", response: approvalsResponse, write: false, summary: "Requests waiting for your decision" }),
  approvalDecide: route({ method: "POST", path: "/approvals/:id/decide", auth: "bearer", scope: "approvals", body: decideApprovalRequest, response: decideApprovalResponse, write: true, summary: "Approve or reject (a comment is required to reject)" }),

  notificationsList: route({ method: "GET", path: "/notifications", auth: "bearer", scope: "notifications", query: notificationsQuery, response: notificationsResponse, write: false, summary: "Your notifications, newest first" }),
  notificationsUnread: route({ method: "GET", path: "/notifications/unread-count", auth: "bearer", scope: "notifications", response: unreadCountResponse, write: false, summary: "Unread notifications" }),
  notificationsMark: route({ method: "POST", path: "/notifications/read", auth: "bearer", scope: "notifications", body: markNotificationsRequest, response: markNotificationsResponse, write: true, summary: "Mark notifications read or unread" }),
  notificationsMarkAll: route({ method: "POST", path: "/notifications/read-all", auth: "bearer", scope: "notifications", response: markNotificationsResponse, write: true, summary: "Mark every notification read" }),

  eodGet: route({ method: "GET", path: "/eod", auth: "bearer", scope: "eod", response: eodResponse, write: false, summary: "Today's end-of-day report, prefilled" }),
  eodSave: route({ method: "POST", path: "/eod", auth: "bearer", scope: "eod", body: saveEodRequest, response: saveEodResponse, write: true, summary: "Send (or save a draft of) the end-of-day report" }),

  chatUnread: route({ method: "GET", path: "/chat/unread", auth: "bearer", scope: "chat", response: chatUnreadResponse, write: false, summary: "Unread chat messages by conversation" }),

  myspaceGet: route({ method: "GET", path: "/myspace", auth: "bearer", scope: "myspace", response: mySpaceResponse, write: false, summary: "Your private to-dos for today and your next reminders" }),
  myspaceParse: route({ method: "POST", path: "/myspace/parse", auth: "bearer", scope: "myspace", body: myParseRequest, response: myParseResponse, write: false, summary: "Read the time in a line of text (for the confirmation chip)" }),
  myspaceCapture: route({ method: "POST", path: "/myspace/capture", auth: "bearer", scope: "myspace", body: myCaptureRequest, response: myCaptureResponse, write: true, summary: "Save a line or the current page as a private to-do, note or reminder" }),
  myspaceTodoDone: route({ method: "POST", path: "/myspace/todos/:id/done", auth: "bearer", scope: "myspace", response: myTodoResultResponse, write: true, summary: "Tick a private to-do off" }),
  myspaceTodoReopen: route({ method: "POST", path: "/myspace/todos/:id/reopen", auth: "bearer", scope: "myspace", response: myTodoResultResponse, write: true, summary: "Undo: the to-do is not done" }),
  myspaceReminderLater: route({ method: "POST", path: "/myspace/reminders/:id/later", auth: "bearer", scope: "myspace", body: myLaterRequest, response: myReminderResultResponse, write: true, summary: "Remind me later: in 10 minutes, in 1 hour or tomorrow at 9:00 AM" }),
  myspaceReminderDone: route({ method: "POST", path: "/myspace/reminders/:id/done", auth: "bearer", scope: "myspace", response: myReminderResultResponse, write: true, summary: "Tick a reminder off (a repeating one stops)" }),
} as const;

export type ExtRouteName = keyof typeof EXT_ROUTES;
type RouteOf<N extends ExtRouteName> = (typeof EXT_ROUTES)[N];
/** Response body of a route (what the extension receives). */
export type ExtResponse<N extends ExtRouteName> = z.output<RouteOf<N>["response"]>;
/** Request body of a route (what the extension sends). */
export type ExtBody<N extends ExtRouteName> = RouteOf<N> extends { body: infer B extends z.ZodType } ? z.input<B> : never;
/** Query of a route. */
export type ExtQuery<N extends ExtRouteName> = RouteOf<N> extends { query: infer Q extends z.ZodType } ? z.input<Q> : never;
