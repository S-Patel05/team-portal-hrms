/**
 * Every route in the portal (contract §2 table), grouped the way people use them (DIRECTION-V3 §4.6,
 * SURFACE-GUIDE §2): the daily four with no heading (Home · Inbox · My work · Chat), then Time and
 * leave, Team, Pay, Work and Admin. Each item has an area hue for its glyph (wayfinding only) and the
 * permission(s) required to see it: items a role cannot use are HIDDEN, never disabled. Routes are
 * unchanged; `/inbox` is an additive alias of the notifications Inbox. CLIENT-SAFE.
 */
import {
  Banknote,
  Bell,
  CalendarDays,
  ChartColumn,
  Clock,
  Contact,
  FileCheck2,
  FileText,
  FolderKanban,
  History,
  House,
  Inbox,
  Keyboard,
  KeyRound,
  ListChecks,
  MessageCircle,
  Network,
  NotebookPen,
  NotebookTabs,
  Palette,
  Puzzle,
  Radio,
  Receipt,
  Rocket,
  Settings2,
  ShieldCheck,
  Sparkles,
  StickyNote,
  TreePalm,
  UserRound,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { AreaHue } from "@/components/shell/area";
import type { Permission } from "@/platform/authz/permissions";

export type NavSectionId = "daily" | "time" | "team" | "pay" | "work" | "admin" | "you";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Area colour of the glyph (DIRECTION-V3 §4.6). Two areas in one group never share a hue. */
  hue: AreaHue;
  section: NavSectionId;
  /** Visible when the actor holds ANY of these permissions (omit = every signed-in user). */
  permission?: Permission | Permission[];
  /** One line shown in Help, on the coming-soon page and in the palette. */
  description: string;
  /** Owning build agent (for the coming-soon page). */
  owner: string;
  /** Routable and searchable, but not listed in the sidebar. */
  hidden?: boolean;
  /** Extra words people search with, in local vocabulary too ("chutti", "payslip"). */
  keywords?: string[];
  /** Other path prefixes that belong to this entry (sidebar active state), e.g. /projects under Clients. */
  matches?: string[];
}

/** Section headings; the daily group has none (DIRECTION-V3 §4.6). */
export const NAV_SECTIONS: { id: NavSectionId; title: string }[] = [
  { id: "daily", title: "" },
  { id: "time", title: "Time and leave" },
  { id: "team", title: "Team" },
  { id: "pay", title: "Pay" },
  { id: "work", title: "Work" },
  { id: "admin", title: "Admin" },
  // Personal pages (profile, keys, devices): searchable, never a sidebar group; the palette labels them "You".
  { id: "you", title: "You" },
];

const PAYROLL_PERMS: Permission[] = ["payroll.prepare", "payroll.approve", "payroll.disburse", "payroll.publish", "compensation.view"];

export const NAV_ITEMS: NavItem[] = [
  // Daily (no heading)
  { title: "Home", href: "/dashboard", icon: House, hue: "gold", section: "daily", description: "Your day in one sentence, what needs you, and your next step.", owner: "Dashboards", keywords: ["dashboard", "today", "overview", "start", "my day"] },
  {
    title: "Inbox",
    href: "/inbox",
    icon: Inbox,
    hue: "blue",
    section: "daily",
    description: "What needs you and what changed: requests to decide, mentions and updates.",
    owner: "People",
    keywords: ["notifications", "updates", "approvals", "requests", "mentions", "needs you"],
    matches: ["/notifications", "/approvals"],
  },
  { title: "My work", href: "/tasks", icon: ListChecks, hue: "green", section: "daily", permission: "tasks.self", description: "Your tasks and the ones you gave others, by due date.", owner: "Work", keywords: ["tasks", "todo", "action items", "kaam"] },
  { title: "Chat", href: "/chat", icon: MessageCircle, hue: "pink", section: "daily", description: "Messages with your team and on projects.", owner: "Chat", keywords: ["messages", "dm", "direct message", "channels", "discussion", "talk"] },
  {
    title: "My space",
    href: "/me",
    icon: StickyNote,
    hue: "teal",
    section: "daily",
    description: "Your private to-dos, notes and reminders. Only you can see them.",
    owner: "My space",
    keywords: ["notes", "personal", "private", "todo", "to-do", "reminder", "remind me", "jotter", "notepad", "yaad"],
  },

  // Time and leave
  { title: "Attendance and timesheet", href: "/attendance", icon: Clock, hue: "sky", section: "time", permission: "attendance.self", description: "Clock in and out, breaks, your hours, and fixing a day.", owner: "Attendance", keywords: ["clock", "clock in", "break", "shift", "hours", "timesheet", "hazri"], matches: ["/timesheets"] },
  { title: "End-of-day report", href: "/eod", icon: NotebookPen, hue: "indigo", section: "time", permission: ["eod.self", "eod.team.read"], description: "Send what you did today, what is next, and any blockers.", owner: "Work", keywords: ["eod", "end of day", "daily report", "report"] },
  { title: "Leave", href: "/leave", icon: TreePalm, hue: "teal", section: "time", permission: "leave.self", description: "Request leave and see the days you have left.", owner: "Leave", keywords: ["leave", "time off", "vacation", "holiday", "chutti", "pto", "sick"] },
  { title: "Holidays and calendar", href: "/leave/calendar", icon: CalendarDays, hue: "red", section: "time", permission: "leave.self", description: "Who is away, and the public holidays on your calendars.", owner: "Leave", keywords: ["holidays", "calendar", "team leave", "who is out"] },

  // Team (leads and up)
  { title: "Working now", href: "/team/now", icon: Radio, hue: "green", section: "team", permission: "attendance.team.read", description: "Who is working right now, in every office.", owner: "Attendance", keywords: ["presence", "overlap", "timezone", "online", "status"] },
  { title: "Team reports", href: "/eod/team", icon: NotebookTabs, hue: "indigo", section: "team", permission: "eod.team.read", description: "Your team's end-of-day reports and blockers.", owner: "Work", keywords: ["eod", "team eod", "blockers", "reports"] },
  { title: "Team timesheets", href: "/timesheets", icon: CalendarDays, hue: "sky", section: "team", permission: "attendance.team.read", description: "Daily, weekly and monthly hours with late and missing days.", owner: "Attendance", keywords: ["hours", "timesheet", "late"], hidden: true },
  { title: "Directory", href: "/directory", icon: Contact, hue: "pink", section: "team", permission: "people.read", description: "Find a colleague, their team, local time and status.", owner: "People", keywords: ["people", "search", "contacts", "colleague", "phone"] },
  { title: "Org chart", href: "/org-chart", icon: Network, hue: "gold", section: "team", permission: "people.read", description: "Who reports to whom across the company.", owner: "People", keywords: ["hierarchy", "reporting", "manager"] },
  { title: "Teams", href: "/teams", icon: UsersRound, hue: "blue", section: "team", permission: "people.read", description: "Teams, their leads and members.", owner: "People" },

  // Pay
  { title: "My salary", href: "/my/salary", icon: Wallet, hue: "lime", section: "pay", permission: "salary.self", description: "Your salary slips, what reached your bank, and proof of payment.", owner: "Payroll", keywords: ["salary", "slip", "payslip", "pay", "tankhwah", "pay stub"] },
  { title: "Payroll", href: "/payroll", icon: Banknote, hue: "green", section: "pay", permission: PAYROLL_PERMS, description: "Monthly payroll: what is sent, what is paid out, and what is left to check.", owner: "Payroll", keywords: ["salary", "remittance", "pkr", "usd", "payroll run"] },
  // Payroll administration, Finance and Expenses: Super Admins only (FINX-01). Everyone else sees only My salary here.
  {
    title: "Finance",
    href: "/finance",
    icon: ChartColumn,
    hue: "sky",
    section: "pay",
    permission: ["finance.view"],
    description: "Cash in every account, money in and out, invoices, retainers, bills and reports.",
    owner: "Finance",
    keywords: ["cash", "bank", "accounts", "reports", "cost", "spend", "fx", "runway", "money"],
    matches: ["/finance/transactions", "/finance/accounts", "/finance/invoices", "/finance/retainers", "/finance/bills", "/finance/reports", "/finance/costs", "/finance/settings", "/finance/recurring"],
  },
  { title: "Expenses", href: "/finance/expenses", icon: Receipt, hue: "gold", section: "pay", permission: ["finance.view", "expenses.manage", "expenses.approve"], description: "Expense claims, receipts and approvals.", owner: "Finance", keywords: ["expense", "receipt", "claim", "reimbursement"] },

  // Work (client projects)
  { title: "Clients and projects", href: "/clients", icon: FolderKanban, hue: "blue", section: "work", permission: ["projects.read", "clients.manage"], description: "Client projects, their sources, chat and specifications.", owner: "Engine", keywords: ["engine", "requirements", "projects", "client"], matches: ["/projects"] },
  { title: "Specifications", href: "/specs", icon: FileText, hue: "teal", section: "work", permission: "specs.read", description: "Every specification, its agreed version and change requests.", owner: "Specs", keywords: ["spec", "srs", "requirements", "baseline", "agreed version"] },
  { title: "Reviews", href: "/reviews", icon: FileCheck2, hue: "green", section: "work", permission: "specs.review", description: "Specifications waiting for your review.", owner: "Specs", keywords: ["spec review", "review"] },

  // Admin
  { title: "Launch the portal", href: "/setup", icon: Rocket, hue: "slate", section: "admin", permission: "settings.manage", description: "Set up the company step by step: settings, people, payroll, email and sign-in.", owner: "People", keywords: ["setup", "launch", "onboarding", "get started", "import roster", "go live", "wizard"], matches: ["/setup/import"] },
  { title: "Import a roster", href: "/setup/import", icon: Users, hue: "slate", section: "admin", permission: "people.manage", description: "Add everyone at once from a CSV or Excel file, checked row by row first.", owner: "People", hidden: true, keywords: ["import", "roster", "csv", "excel", "spreadsheet", "bulk add", "upload people"] },
  { title: "People", href: "/people", icon: Users, hue: "slate", section: "admin", permission: "people.manage", description: "Employee records, documents, onboarding and offboarding.", owner: "People", keywords: ["employees", "hr", "onboarding", "add person"] },
  { title: "Settings", href: "/settings", icon: Settings2, hue: "slate", section: "admin", permission: "settings.manage", description: "Company profile, work week, time zones and holidays.", owner: "People", keywords: ["configuration", "company settings", "work week"] },
  { title: "Leave policies", href: "/settings/leave", icon: TreePalm, hue: "slate", section: "admin", permission: "leave.manage", description: "Leave types, how days build up, carry-over and balances.", owner: "Leave", keywords: ["accrual", "carry over", "balances"] },
  { title: "Access and roles", href: "/admin/access", icon: ShieldCheck, hue: "slate", section: "admin", permission: "roles.manage", description: "Who can see and do what, allowed emails and view-as.", owner: "People", keywords: ["permissions", "rbac", "grant", "roles"] },
  { title: "Connected devices", href: "/admin/devices", icon: Puzzle, hue: "slate", section: "admin", permission: "people.manage", description: "Every browser connected with the Chrome extension, and who it belongs to.", owner: "Extension", keywords: ["extension", "chrome", "browser", "disconnect", "devices"] },
  { title: "Audit log", href: "/admin/audit", icon: History, hue: "slate", section: "admin", permission: "audit.read", description: "A plain record of sensitive actions and reads.", owner: "People", keywords: ["history", "security", "audit"] },
  { title: "AI and vault", href: "/admin/ai", icon: KeyRound, hue: "slate", section: "admin", permission: ["ai.manage", "vault.manage"], description: "AI providers, models, budgets and keys.", owner: "Engine", keywords: ["anthropic", "openai", "keys", "budget"] },
  { title: "Brand and legal kit", href: "/admin/brand-kit", icon: Palette, hue: "slate", section: "admin", permission: "brandkit.manage", description: "Logo, letterhead, terms, stamp and signature for documents.", owner: "Exports", keywords: ["logo", "letterhead", "brand"] },

  // Routable and searchable, not in the sidebar
  { title: "Transactions", href: "/finance/transactions", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.view", description: "Every money movement: record money in, out and transfers, with history and undo.", owner: "Finance", hidden: true, keywords: ["cash book", "ledger", "transfer", "money in", "money out", "income"] },
  { title: "Accounts", href: "/finance/accounts", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.view", description: "Company bank accounts, wallets and cash with balances; import statements and reconcile.", owner: "Finance", hidden: true, keywords: ["bank accounts", "balance", "bank", "wise", "reconcile", "statement", "import"] },
  { title: "Invoices", href: "/finance/invoices", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.view", description: "Client invoices, payments received, overdue and aging.", owner: "Finance", hidden: true, keywords: ["receivables", "owed", "overdue", "aging", "client payment", "milestone"] },
  { title: "Retainers", href: "/finance/retainers", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.view", description: "Client retainers, automatic invoices, renewals and monthly recurring revenue.", owner: "Finance", hidden: true, keywords: ["mrr", "recurring revenue", "renewal", "subscription"] },
  { title: "Bills", href: "/finance/bills", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.view", description: "Bills to pay with due dates, and recurring costs coming up.", owner: "Finance", hidden: true, keywords: ["payables", "due", "vendor", "contractor", "pay"] },
  { title: "Reports", href: "/finance/reports", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.view", description: "Cash flow, profit and loss, revenue by client, payroll trend, runway and budgets.", owner: "Finance", hidden: true, keywords: ["p&l", "profit", "loss", "cash flow", "runway", "budget", "export", "excel", "csv", "finance reports"] },
  { title: "Recurring", href: "/finance/recurring", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.manage", description: "Fixed monthly costs such as rent and software, recorded on their day each month.", owner: "Finance", hidden: true, keywords: ["recurring expenses", "subscription", "saas", "rent", "monthly"] },
  { title: "Costs", href: "/finance/costs", icon: ChartColumn, hue: "sky", section: "pay", permission: "finance.view", description: "Payroll and expense costs month by month, with the exchange rate used.", owner: "Finance", hidden: true, keywords: ["payroll cost", "expense cost", "fx", "remittance", "rate"] },
  { title: "Approvals", href: "/approvals", icon: Inbox, hue: "blue", section: "daily", description: "Requests waiting for your decision, and the ones you sent.", owner: "People", hidden: true, keywords: ["approve", "requests", "decide", "delegate", "delegation", "my requests"] },
  { title: "Notifications", href: "/notifications", icon: Bell, hue: "blue", section: "daily", description: "Your updates and notification settings.", owner: "People", hidden: true, keywords: ["alerts", "notification settings"] },
  { title: "Profile", href: "/profile", icon: UserRound, hue: "slate", section: "you", description: "Your profile, photo, appearance and contact details.", owner: "People", hidden: true, keywords: ["me", "account", "appearance", "theme", "dark mode", "light mode", "text size"] },
  { title: "Welcome steps", href: "/welcome", icon: Sparkles, hue: "slate", section: "you", description: "Your first steps: profile and photo, alerts, the Chrome extension, shortcuts and the tour.", owner: "People", hidden: true, keywords: ["welcome", "get started", "first steps", "onboarding", "tour"] },
  { title: "Keyboard shortcuts", href: "/settings/shortcuts", icon: Keyboard, hue: "slate", section: "you", description: "See, change or turn off your keyboard shortcuts.", owner: "Shell", hidden: true, keywords: ["keys", "hotkeys", "customise", "customize"] },
  { title: "Connected devices", href: "/settings/devices", icon: Puzzle, hue: "slate", section: "you", description: "Browsers where the Chrome extension uses your account. Disconnect any of them.", owner: "Extension", hidden: true, keywords: ["extension", "chrome", "browser", "disconnect", "sessions"] },
];

export function navAllows(item: Pick<NavItem, "permission">, permissions: ReadonlySet<string> | readonly string[]): boolean {
  if (!item.permission) return true;
  const set = permissions instanceof Set ? permissions : new Set(permissions as readonly string[]);
  const required = Array.isArray(item.permission) ? item.permission : [item.permission];
  return required.some((p) => set.has(p));
}

export function visibleNav(permissions: readonly string[]) {
  const set = new Set(permissions);
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: NAV_ITEMS.filter((i) => i.section === section.id && !i.hidden && navAllows(i, set)),
  })).filter((s) => s.items.length > 0);
}

/** Longest nav href that prefixes `pathname` (for active state + coming-soon lookup). */
export function matchNav(pathname: string): NavItem | undefined {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(prefix + "/");
  return (
    [...NAV_ITEMS].sort((a, b) => b.href.length - a.href.length).find((i) => under(i.href)) ??
    NAV_ITEMS.find((i) => i.matches?.some(under))
  );
}

/** The sidebar entry that should look active for `pathname` (hidden routes light up their parent). */
export function activeNavHref(pathname: string): string | undefined {
  const m = matchNav(pathname);
  if (!m) return undefined;
  if (!m.hidden) return m.href;
  const parent = NAV_ITEMS.find((i) => !i.hidden && i.matches?.some((p) => pathname === p || pathname.startsWith(p + "/")));
  return parent?.href;
}
