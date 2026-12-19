/**
 * Launch the portal (`/setup`): the ordered setup steps a Super Admin walks through on a clean
 * company, and the pure rules that decide each step's state. CLIENT-SAFE (no server imports): the
 * server gathers `LaunchFacts` from the real data (facts.ts) and the saved choices (`launch_steps`);
 * everything here is a function of those two, so it is unit-tested without a database.
 *
 * A step is DONE when its data exists ("a team exists"), or, for steps that review defaults the portal
 * already filled in (holidays, leave, the work week), when someone pressed "I checked this". A step
 * can be SKIPPED ("Skip for now"); skipping never blocks anything and can be undone. Setup is FINISHED
 * when no step is left to do.
 */
import type { Permission } from "@/platform/authz/permissions";

export const LAUNCH_STEP_IDS = [
  "company",
  "brand",
  "schedule",
  "holidays",
  "leave",
  "teams",
  "people",
  "payroll",
  "finance",
  "ai",
  "email",
  "google",
  "extension",
  "golive",
] as const;
export type LaunchStepId = (typeof LAUNCH_STEP_IDS)[number];

export function isLaunchStepId(v: unknown): v is LaunchStepId {
  return typeof v === "string" && (LAUNCH_STEP_IDS as readonly string[]).includes(v);
}

/** What the server knows about the company right now (counts and flags only, never secrets). */
export interface LaunchFacts {
  company: { logo: boolean; saved: boolean; name: string; /** Listed zone ids in order (empty = not chosen yet). */ timeZones: string[]; defaultTimezone: string; baseCurrency: string; payoutCurrency: string | null; workWeek: number[] };
  brand: { published: boolean; draft: boolean };
  schedule: { shifts: number; defaultShift: string | null; changedByPerson: boolean };
  /** `thisYear`: holidays in the next 12 months (late in the year, "this year" is almost over). */
  holidays: { calendars: number; thisYear: number; provisional: number; changedByPerson: boolean };
  leave: { types: number; policies: number; changedByPerson: boolean };
  teams: { teams: number; teamTypes: number };
  /** `others`: active people who are not Super Admins. */
  people: { active: number; others: number };
  /**
   * `active`: active people the portal pays (everyone but the Owner, who is not on payroll).
   * `withSalary`: how many of them have pay on file.
   */
  payroll: { withSalary: number; active: number };
  finance: { accounts: number };
  ai: { credentials: number; working: number };
  email: { sending: boolean; configured: boolean; lastTestOk: boolean | null; devMode: boolean };
  google: { configured: boolean; redirectUri: string; googleSignIns: number };
  extension: { allowedIds: number; connected: number; zipAvailable: boolean };
  /**
   * Everyone active except the person looking (the same people "Send welcome emails" reaches, other
   * Super Admins included): how many signed in at least once, and how many got a welcome email.
   */
  golive: { others: number; signedIn: number; welcomed: number };
}

export type SavedChoice = "skipped" | "confirmed";
export type LaunchProgress = Partial<Record<LaunchStepId, SavedChoice>>;

export interface LaunchStepDef {
  id: LaunchStepId;
  title: string;
  /** Why it matters, in one or two short sentences. */
  why: string;
  minutes: number;
  /** The real page that does this step. */
  href: string;
  hrefLabel: string;
  /** Steps that review what the portal already filled in: "I checked this" ticks them. */
  confirmable?: boolean;
  /**
   * Why "I checked this" cannot tick the step yet (null = it can). A check only counts once the data
   * it reviews is there (for example, everyone on payroll has a salary).
   */
  confirmBlocked?: (f: LaunchFacts) => string | null;
  /** The status line once someone pressed "I checked this" (the data alone did not tick it). */
  confirmedStatus?: (f: LaunchFacts) => string;
  /** The viewer needs ANY of these to act on the step (else "A Super Admin does this step"). */
  needs: Permission[];
  /** True when the real data shows the step is done. */
  autoDone: (f: LaunchFacts) => boolean;
  /** One sentence on what is true now. */
  status: (f: LaunchFacts) => string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "America/New_York and Europe/London, USD paid out in GBP" (the zones and currencies the company runs on). */
function regionSummary(f: LaunchFacts): string {
  const ids = f.company.timeZones;
  const zones = ids.length === 0 ? "no time zones yet (days count in UTC)" : ids.length === 1 ? ids[0]! : `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`;
  const money = f.company.payoutCurrency ? `${f.company.baseCurrency} paid out in ${f.company.payoutCurrency}` : f.company.baseCurrency;
  return `${zones}, ${money}`;
}

export const LAUNCH_STEPS: LaunchStepDef[] = [
  {
    id: "company",
    title: "Company profile, logo, time zones, currencies and work week",
    why: "Every date, report and leave day counts from your time zones and work week, and payroll and the books use your currencies. The logo appears on documents and emails.",
    minutes: 3,
    href: "/settings",
    hrefLabel: "Open company settings",
    confirmable: true,
    needs: ["settings.manage"],
    autoDone: (f) => f.company.logo && f.company.saved && f.company.timeZones.length > 0,
    confirmBlocked: (f) => (f.company.timeZones.length === 0 ? "Choose the company's time zones in company settings first." : null),
    status: (f) =>
      f.company.timeZones.length === 0
        ? "Choose the time zones your company works in. Until you do, every day counts in UTC."
        : f.company.logo
        ? f.company.saved
          ? `Your logo and company details are saved. ${regionSummary(f)}`
          : "The logo is in. Check the details and press Save once."
        : `No logo yet. The details use the defaults until you save them (${regionSummary(f)}).`,
    confirmedStatus: (f) => (f.company.logo ? "You checked the company details. The logo is in." : "You checked the company details. Add a logo when you have one."),
  },
  {
    id: "brand",
    title: "Brand and legal kit",
    why: "Proposals and specifications use this letterhead, these terms and this signature. Clients see it.",
    minutes: 10,
    href: "/admin/brand-kit",
    hrefLabel: "Open the brand kit",
    needs: ["brandkit.manage"],
    autoDone: (f) => f.brand.published,
    status: (f) => (f.brand.published ? "A brand kit is published." : f.brand.draft ? "A draft is started. Publish it when it is ready." : "No brand kit yet."),
  },
  {
    id: "schedule",
    title: "Work schedule and shifts",
    why: "Clock-in times and lateness are judged against the shift. Night shifts for US clients go here too.",
    minutes: 3,
    href: "/attendance/shifts",
    hrefLabel: "Open shifts",
    confirmable: true,
    needs: ["settings.manage", "people.manage"],
    autoDone: (f) => f.schedule.shifts > 0 && f.schedule.changedByPerson,
    status: (f) =>
      f.schedule.shifts === 0
        ? "No shifts yet. Add at least one default shift."
        : f.schedule.defaultShift
          ? `${plural(f.schedule.shifts, "shift")}. The default is "${f.schedule.defaultShift}".`
          : `${plural(f.schedule.shifts, "shift")}, but none is the default yet.`,
    confirmedStatus: (f) => (f.schedule.defaultShift ? `You checked the shifts. The default is "${f.schedule.defaultShift}".` : `You checked the shifts (${plural(f.schedule.shifts, "shift")}).`),
  },
  {
    id: "holidays",
    title: "Holidays",
    why: "Holidays are not counted as leave days. Islamic dates are provisional until you confirm them.",
    minutes: 2,
    href: "/settings/leave/holidays",
    hrefLabel: "Review holidays",
    confirmable: true,
    needs: ["holidays.manage"],
    autoDone: (f) => f.holidays.thisYear > 0 && f.holidays.changedByPerson,
    status: (f) =>
      f.holidays.calendars === 0
        ? "No holiday calendars yet."
        : `${plural(f.holidays.calendars, "calendar")} with ${plural(f.holidays.thisYear, "holiday")} in the next 12 months${f.holidays.provisional ? `, ${f.holidays.provisional} still provisional` : ""}.`,
    confirmedStatus: (f) => `You checked the holidays: ${plural(f.holidays.thisYear, "holiday")} in the next 12 months${f.holidays.provisional ? `, ${f.holidays.provisional} still provisional` : ""}.`,
  },
  {
    id: "leave",
    title: "Leave policies",
    why: "Balances, carry-over and who approves come from these rules. Set them before anyone asks for leave.",
    minutes: 3,
    href: "/settings/leave",
    hrefLabel: "Review leave policies",
    confirmable: true,
    needs: ["leave.manage"],
    autoDone: (f) => f.leave.policies > 0 && f.leave.changedByPerson,
    status: (f) => (f.leave.types === 0 ? "No leave types yet." : `${plural(f.leave.types, "leave type")} and ${plural(f.leave.policies, "policy", "policies")} ready to review.`),
    confirmedStatus: (f) => `You checked ${plural(f.leave.types, "leave type")} and ${plural(f.leave.policies, "policy", "policies")}.`,
  },
  {
    id: "teams",
    title: "Teams and team types",
    why: "Teams decide who sees whose reports and who approves leave. Leads are set per team.",
    minutes: 3,
    href: "/teams",
    hrefLabel: "Open teams",
    needs: ["teams.manage"],
    autoDone: (f) => f.teams.teams > 0,
    status: (f) => (f.teams.teams > 0 ? `${plural(f.teams.teams, "team")} and ${plural(f.teams.teamTypes, "team type")}.` : "No teams yet. You can also create them during the roster import."),
  },
  {
    id: "people",
    title: "Add your people",
    why: "Add one person, or import everyone from a spreadsheet. Legal names go on slips; work names everywhere else.",
    minutes: 5,
    href: "/setup/import",
    hrefLabel: "Import a roster",
    needs: ["people.manage"],
    autoDone: (f) => f.people.others > 0,
    status: (f) => (f.people.others > 0 ? `${plural(f.people.active, "active person", "active people")} in the portal.` : "Only the Super Admins are in the portal so far."),
  },
  {
    id: "payroll",
    title: "Payroll settings and salaries",
    why: "Payroll drafts each month from these salaries. The salary slip shows your signatory and footer.",
    minutes: 5,
    href: "/payroll/compensation",
    hrefLabel: "Open salaries",
    // Salaries are data, but the slip settings (signatory, footer) need a person to look: never auto.
    confirmable: true,
    needs: ["compensation.manage"],
    autoDone: () => false,
    confirmBlocked: (f) =>
      f.payroll.active === 0
        ? "Add the people you pay first."
        : f.payroll.withSalary < f.payroll.active
          ? `Add a salary for ${plural(f.payroll.active - f.payroll.withSalary, "more person", "more people")} first.`
          : null,
    status: (f) =>
      f.payroll.active === 0
        ? "Nobody to pay yet. The Owner is not on payroll."
        : `${f.payroll.withSalary} of ${plural(f.payroll.active, "person", "people")} on payroll ${f.payroll.active === 1 ? "has" : "have"} a salary on file. Then check the slip's signatory and footer.`,
    confirmedStatus: (f) => `Everyone on payroll has a salary (${f.payroll.active}), and you checked the slip settings.`,
  },
  {
    id: "finance",
    title: "Finance accounts and opening balances",
    why: "Add each bank account, wallet and cash box with its balance on the day you start. Reports start from it.",
    minutes: 5,
    href: "/finance/accounts",
    hrefLabel: "Open accounts",
    needs: ["finance.manage"],
    autoDone: (f) => f.finance.accounts > 0,
    status: (f) => (f.finance.accounts > 0 ? `${plural(f.finance.accounts, "account")} with an opening balance.` : "No accounts yet."),
  },
  {
    id: "ai",
    title: "AI keys",
    why: "The requirements engine needs at least one working AI key. Keys are encrypted and never shown again.",
    minutes: 3,
    href: "/admin/ai",
    hrefLabel: "Open AI and vault",
    needs: ["ai.manage", "vault.manage"],
    autoDone: (f) => f.ai.working > 0,
    status: (f) =>
      f.ai.credentials === 0 ? "No AI key yet." : f.ai.working > 0 ? `${plural(f.ai.working, "key")} tested and working.` : `${plural(f.ai.credentials, "key")} added. Press Test to check it.`,
  },
  {
    id: "email",
    title: "Email sending",
    why: "Approvals, reminders and welcome emails need working email. Send yourself a test first.",
    minutes: 3,
    href: "/settings#email",
    hrefLabel: "Open email settings",
    needs: ["settings.manage"],
    autoDone: (f) => f.email.sending && f.email.lastTestOk === true,
    status: (f) =>
      !f.email.sending
        ? f.email.devMode
          ? "Development mode: emails are only written to the server log."
          : "Email is off. Emails are only written to the server log."
        : !f.email.configured
          ? "The mail server details are missing."
          : f.email.lastTestOk === true
            ? "The last test email was delivered."
            : f.email.lastTestOk === false
              ? "The last test email failed."
              : "Ready. Send a test email to check it.",
  },
  {
    id: "google",
    title: "Google sign-in check",
    why: "Everyone signs in with Google. Google must know the portal's address, or sign-in fails.",
    minutes: 5,
    href: "/admin/access",
    hrefLabel: "Open access and roles",
    needs: ["settings.manage"],
    autoDone: (f) => f.google.configured && f.google.googleSignIns > 0,
    status: (f) =>
      !f.google.configured
        ? "Google sign-in is not set up on the server yet."
        : f.google.googleSignIns > 0
          ? "Google sign-in works. Someone has signed in with it."
          : "Set up. Nobody has signed in with Google yet.",
  },
  {
    id: "extension",
    title: "The Chrome extension",
    why: "People clock in, ask for leave and see alerts from the browser toolbar.",
    minutes: 3,
    href: "/settings/devices",
    hrefLabel: "Open connected devices",
    needs: ["settings.manage", "people.manage"],
    autoDone: (f) => f.extension.connected > 0,
    status: (f) =>
      f.extension.allowedIds === 0
        ? "The server does not allow any extension yet (EXTENSION_IDS is empty)."
        : f.extension.connected > 0
          ? `${plural(f.extension.connected, "browser")} connected.`
          : "Allowed on the server. No browser is connected yet.",
  },
  {
    id: "golive",
    title: "Invite your team and go live",
    why: "Each person gets a welcome email with the sign-in link. Nothing is sent until you press the button.",
    minutes: 2,
    href: "/people",
    hrefLabel: "Open people",
    confirmable: true,
    needs: ["people.manage"],
    autoDone: (f) => f.golive.others > 0 && f.golive.others <= Math.max(f.golive.signedIn, f.golive.welcomed),
    status: (f) =>
      f.golive.others === 0
        ? "Add people first. Then send them a welcome email."
        : `${f.golive.welcomed} of ${plural(f.golive.others, "person", "people")} welcomed. ${f.golive.signedIn} signed in.`,
    confirmedStatus: (f) => (f.golive.others === 0 ? "You marked the company as live." : `You marked the company as live. ${f.golive.welcomed} of ${plural(f.golive.others, "person", "people")} welcomed, ${f.golive.signedIn} signed in.`),
  },
];

export const LAUNCH_STEP_BY_ID = Object.fromEntries(LAUNCH_STEPS.map((s) => [s.id, s])) as Record<LaunchStepId, LaunchStepDef>;

export type LaunchStepState = "done" | "skipped" | "todo";

export interface LaunchStepView {
  id: LaunchStepId;
  number: number;
  state: LaunchStepState;
  /** True when the data shows it (as opposed to "I checked this"). */
  auto: boolean;
  status: string;
  /** Why "I checked this" cannot tick it yet (confirmable steps only; null = it can). */
  confirmBlocked: string | null;
}

export interface LaunchSummary {
  steps: LaunchStepView[];
  done: number;
  skipped: number;
  total: number;
  /** The first step still to do (null when finished). */
  next: LaunchStepId | null;
  finished: boolean;
  /** Minutes left for the steps still to do. */
  minutesLeft: number;
}

/**
 * The state of every step: data first (a step whose data exists is done even if it was skipped),
 * then the saved choice. Pure.
 */
export function summarizeLaunch(facts: LaunchFacts, progress: LaunchProgress): LaunchSummary {
  const steps = LAUNCH_STEPS.map((def, i): LaunchStepView => {
    const auto = def.autoDone(facts);
    const saved = progress[def.id];
    const confirmBlocked = def.confirmable ? (def.confirmBlocked?.(facts) ?? null) : null;
    const confirmed = saved === "confirmed" && Boolean(def.confirmable) && confirmBlocked === null;
    const state: LaunchStepState = auto || confirmed ? "done" : saved === "skipped" ? "skipped" : "todo";
    // A step ticked by "I checked this" says so, rather than repeating what was left to do.
    const status = !auto && confirmed && def.confirmedStatus ? def.confirmedStatus(facts) : def.status(facts);
    return { id: def.id, number: i + 1, state, auto, status, confirmBlocked };
  });
  const todo = steps.filter((s) => s.state === "todo");
  return {
    steps,
    done: steps.filter((s) => s.state === "done").length,
    skipped: steps.filter((s) => s.state === "skipped").length,
    total: steps.length,
    next: todo[0]?.id ?? null,
    finished: todo.length === 0,
    minutesLeft: todo.reduce((m, s) => m + LAUNCH_STEP_BY_ID[s.id].minutes, 0),
  };
}

/** May the viewer act on this step? (Otherwise the step shows "A Super Admin does this step".) */
export function canActOnStep(def: LaunchStepDef, permissions: { has: (p: string) => boolean } | readonly string[]): boolean {
  const has = Array.isArray(permissions) ? (p: string) => permissions.includes(p) : (p: string) => (permissions as { has: (p: string) => boolean }).has(p);
  return def.needs.some((p) => has(p));
}

export interface QuickSuggestion {
  id: string;
  text: string;
  minutes: number;
  step: LaunchStepId;
}

/**
 * "Quick launch suggestions": the few orders that save the most pain, shown while they still apply
 * (at most three, most useful first). Pure.
 */
export function quickSuggestions(summary: LaunchSummary): QuickSuggestion[] {
  const state = Object.fromEntries(summary.steps.map((s) => [s.id, s.state])) as Record<LaunchStepId, LaunchStepState>;
  const open = (id: LaunchStepId) => state[id] !== "done";
  const out: QuickSuggestion[] = [];
  if (open("people")) out.push({ id: "roster-first", text: "Import your roster first. It can create your teams too.", minutes: 5, step: "people" });
  if (open("leave")) out.push({ id: "leave-before-requests", text: "Set leave policy before people request leave.", minutes: 3, step: "leave" });
  if (open("holidays")) out.push({ id: "holidays-before-leave", text: "Confirm the coming year's holidays so leave counts the right days.", minutes: 2, step: "holidays" });
  if (open("email") && open("golive")) out.push({ id: "test-email", text: "Send yourself a test email before you invite anyone.", minutes: 1, step: "email" });
  if (open("google") && open("golive")) out.push({ id: "google-before-invite", text: "Check Google sign-in before the welcome emails go out.", minutes: 5, step: "google" });
  if (!open("people") && open("payroll")) out.push({ id: "salaries-before-payroll", text: "Add salaries now, so the first payroll drafts itself.", minutes: 5, step: "payroll" });
  return out.slice(0, 3);
}

/** "About 45 minutes" / "About 1 hour 5 minutes" / "About 3 minutes". */
export function minutesLabel(min: number): string {
  if (min < 60) return `About ${plural(min, "minute")}`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `About ${plural(h, "hour")}${m ? ` ${plural(m, "minute")}` : ""}`;
}

/** Home: "Hide from Home" on the launch card (30 days; read on the server so the card never flashes). */
export const LAUNCH_HIDDEN_COOKIE = "kw-launch-hidden";
