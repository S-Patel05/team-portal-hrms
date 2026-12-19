/**
 * Roles and permissions (RBAC-01). CLIENT-SAFE (no server imports): the nav and palette
 * filter on these names. The default role matrix is defined here, in code, reviewed in
 * PRs; only per-user overrides live in the database (`permission_overrides`).
 *
 * Scopes: "self" = own records, "team" = members of teams the actor leads plus the
 * actor's reporting subtree (and self), "org" = everyone.
 */

export const ROLES = ["super_admin", "admin", "manager", "team_lead", "employee"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  manager: "Manager",
  team_lead: "Team Lead",
  employee: "Employee",
};

/**
 * What each role allows, in three plain lines (shown under the role picker on Access and roles).
 * Words only: the matrix below stays the source of truth; keep these in step with it.
 */
export const ROLE_SUMMARY: Record<Role, [string, string, string]> = {
  super_admin: ["Everything in the portal, including company money and payroll", "The only role that records expenses, runs payroll and sees everyone’s pay", "Can give any permission to anyone"],
  admin: ["Add and edit people, teams and their roles", "Set leave policies, holidays and company settings", "Read the audit log and run clients and projects"],
  manager: ["Approve leave and timesheets for everyone", "Run clients, projects, proposals and agreed specifications", "See prices and share documents with clients"],
  team_lead: ["Approve leave and timesheets for their team", "See their team’s attendance and end-of-day reports", "Give action items to people in their team"],
  employee: ["Clock in, ask for leave and write end-of-day reports", "See their own salary and slips in My salary", "Work on their own tasks and the projects they are on"],
};

/** Rank for escalation guards: an actor may only manage roles strictly below their own. */
export const ROLE_RANK: Record<Role, number> = {
  super_admin: 50,
  admin: 40,
  manager: 30,
  team_lead: 20,
  employee: 10,
};

export const PERMISSIONS = [
  // people & org
  "people.read",
  "people.manage",
  "teams.manage",
  "roles.manage",
  "audit.read",
  "impersonate",
  "settings.manage",
  // attendance & presence
  "attendance.self",
  "attendance.team.read",
  "attendance.team.approve",
  "presence.self",
  // work
  "tasks.self",
  "tasks.assign",
  "eod.self",
  "eod.team.read",
  // leave
  "leave.self",
  "leave.approve",
  "leave.manage",
  "holidays.manage",
  // payroll & finance
  "compensation.view",
  "compensation.manage",
  "payroll.prepare",
  "payroll.approve",
  "payroll.disburse",
  "payroll.publish",
  "finance.view",
  "finance.manage",
  "expenses.manage",
  "expenses.approve",
  "salary.self",
  // engine
  "ai.manage",
  "vault.manage",
  "clients.manage",
  "projects.read",
  "projects.manage",
  "engine.run",
  "specs.read",
  "specs.edit",
  "specs.baseline",
  "specs.review",
  "changes.request",
  "changes.approve",
  "proposals.read",
  "proposals.manage",
  "pricing.view",
  "pricing.share_external",
  "exports.create",
  "share.manage",
  "brandkit.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type Scope = "self" | "team" | "org";

export const SCOPE_RANK: Record<Scope, number> = { self: 1, team: 2, org: 3 };

/**
 * Company-wide permissions that have no meaningful narrower scope: finance dashboards,
 * exports, categories/vendors/settings and expense entries are not owned by an employee, so
 * a "team" or "self" grant cannot be enforced row by row and would otherwise act org-wide.
 * They count ONLY at org scope: a narrower per-user grant is refused when granted and
 * ignored when resolving an actor's permissions (`resolvePermissions`). Payroll applies the
 * same rule inside its module (`canPayroll`).
 */
export const ORG_ONLY_PERMISSIONS = ["finance.view", "finance.manage", "expenses.manage", "expenses.approve", "people.manage"] as const satisfies readonly Permission[];
// people.manage is org-only too: the People services (records, legal names, payout details,
// documents, checklists, sign-in identity) authorize it company-wide, so a "team" grant
// would otherwise act on everyone (BUILD-CONTRACT §9, ORG-09, AUTH-03).

/**
 * Top management only (FINX-01, user decision 2026-11-25): company finances, expenses, payroll
 * administration and compensation belong to Super Admins. No other role holds them by default,
 * and they are never effective for anyone below Super Admin, even through a per-user grant
 * (`resolvePermissions` drops them, `scopeOf` refuses them, the Access API refuses the grant).
 * `salary.self` (everyone's own pay) is NOT in this list.
 */
export const TOP_MANAGEMENT_PERMISSIONS = [
  "finance.view",
  "finance.manage",
  "expenses.manage",
  "expenses.approve",
  "payroll.prepare",
  "payroll.approve",
  "payroll.disburse",
  "payroll.publish",
  "compensation.view",
  "compensation.manage",
] as const satisfies readonly Permission[];

export function isTopManagementPermission(permission: Permission | string): boolean {
  return (TOP_MANAGEMENT_PERMISSIONS as readonly string[]).includes(permission);
}

/** May someone of `role` ever hold `permission`? False only for top-management permissions below Super Admin. */
export function roleMayHold(role: Role, permission: Permission | string): boolean {
  return role === "super_admin" || !isTopManagementPermission(permission);
}

/** Permissions only a Super Admin may grant (or restore by removing a deny). */
export const SUPER_ADMIN_ONLY_GRANTS = ["pricing.share_external", ...TOP_MANAGEMENT_PERMISSIONS] as const satisfies readonly Permission[];

export function isSuperAdminOnlyGrant(permission: Permission | string): boolean {
  return (SUPER_ADMIN_ONLY_GRANTS as readonly string[]).includes(permission);
}

/** Can a per-user grant of `permission` meaningfully be narrower than company-wide? (UI hint; payroll counts only at org scope.) */
export function allowsNarrowScope(permission: Permission): boolean {
  return !isOrgOnlyPermission(permission) && !permission.startsWith("payroll.");
}

export function isOrgOnlyPermission(permission: Permission): boolean {
  return (ORG_ONLY_PERMISSIONS as readonly Permission[]).includes(permission);
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);
}

export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  "people.read": "Browse the directory and org chart",
  "people.manage": "Create, edit, archive employees",
  "teams.manage": "Create teams and manage memberships",
  "roles.manage": "Change roles and grant permissions",
  "audit.read": "View the audit log",
  impersonate: "View the portal as another user (read-only)",
  "settings.manage": "Configure company settings",
  "attendance.self": "Clock in/out and view own timesheet",
  "attendance.team.read": "View team attendance and timesheets",
  "attendance.team.approve": "Approve attendance corrections",
  "presence.self": "Set own presence status",
  "tasks.self": "Manage own action items",
  "tasks.assign": "Assign action items to others",
  "eod.self": "Submit end-of-day reports",
  "eod.team.read": "Review team end-of-day reports",
  "leave.self": "Request leave",
  "leave.approve": "Approve leave requests",
  "leave.manage": "Manage leave types, policies and balances",
  "holidays.manage": "Maintain holiday calendars",
  "compensation.view": "View employee compensation",
  "compensation.manage": "Edit employee compensation",
  "payroll.prepare": "Prepare payroll runs",
  "payroll.approve": "Approve payroll runs (checker)",
  "payroll.disburse": "Record remittances and disbursements",
  "payroll.publish": "Publish salary slips",
  "finance.view": "View finance dashboards and exports",
  "finance.manage": "Manage finance settings and categories",
  "expenses.manage": "Record expenses",
  "expenses.approve": "Approve expenses above the threshold",
  "salary.self": "View own salary history and slips",
  "ai.manage": "Configure AI providers, models and budgets",
  "vault.manage": "Manage vaulted AI provider keys",
  "clients.manage": "Create and edit clients",
  "projects.read": "View client projects",
  "projects.manage": "Create and manage client projects",
  "engine.run": "Run the requirements engine",
  "specs.read": "Read specifications",
  "specs.edit": "Edit specification drafts",
  "specs.baseline": "Baseline specification versions",
  "specs.review": "Review assigned specifications",
  "changes.request": "Raise change requests",
  "changes.approve": "Approve change requests",
  "proposals.read": "Read proposals (pricing removed)",
  "proposals.manage": "Create and edit proposals",
  "pricing.view": "View pricing",
  "pricing.share_external": "Share priced documents with clients",
  "exports.create": "Export PDF/DOCX documents",
  "share.manage": "Create and revoke client share links",
  "brandkit.manage": "Manage the brand and legal kit",
};

type Grants = Partial<Record<Permission, Scope>>;

const EMPLOYEE: Grants = {
  "people.read": "org",
  "attendance.self": "self",
  "presence.self": "self",
  "tasks.self": "self",
  "eod.self": "self",
  "leave.self": "self",
  "salary.self": "self",
  "projects.read": "self",
  "specs.read": "self",
  "specs.edit": "self",
  "specs.review": "self",
  "engine.run": "self",
  "changes.request": "self",
  "proposals.read": "self",
};

const TEAM_LEAD: Grants = {
  ...EMPLOYEE,
  "attendance.team.read": "team",
  "attendance.team.approve": "team",
  "tasks.assign": "team",
  "eod.team.read": "team",
  "leave.approve": "team",
  "projects.read": "org",
  "specs.read": "org",
  "specs.edit": "org",
  "engine.run": "org",
  "changes.request": "org",
  "proposals.read": "org",
};

const MANAGER: Grants = {
  ...TEAM_LEAD,
  "teams.manage": "org",
  "attendance.team.read": "org",
  "attendance.team.approve": "org",
  "tasks.assign": "org",
  "eod.team.read": "org",
  "leave.approve": "org",
  // No finance, expenses, payroll administration or compensation: Super Admin only (FINX-01).
  "clients.manage": "org",
  "projects.manage": "org",
  "specs.baseline": "org",
  "changes.approve": "org",
  "proposals.manage": "org",
  "pricing.view": "org",
  "exports.create": "org",
  "share.manage": "org",
};

const ADMIN: Grants = {
  ...TEAM_LEAD,
  "people.manage": "org",
  "teams.manage": "org",
  "roles.manage": "org",
  "audit.read": "org",
  "settings.manage": "org",
  "attendance.team.read": "org",
  "attendance.team.approve": "org",
  "tasks.assign": "org",
  "eod.team.read": "org",
  "leave.approve": "org",
  "leave.manage": "org",
  "holidays.manage": "org",
  // No finance, expenses, payroll administration or compensation: Super Admin only (FINX-01).
  "clients.manage": "org",
  "projects.manage": "org",
  "exports.create": "org",
  "share.manage": "org",
  "proposals.manage": "org",
  "brandkit.manage": "org",
  // NOTE: no pricing.view — Admin only by explicit grant (RBAC-03).
};

const SUPER_ADMIN: Grants = Object.fromEntries(
  PERMISSIONS.filter((p) => p !== "pricing.share_external").map((p) => [p, "org" as Scope]),
) as Grants;

/** The default role → permission matrix. `pricing.share_external` is grant-only for everyone. */
export const ROLE_PERMISSIONS: Record<Role, Grants> = {
  super_admin: SUPER_ADMIN,
  admin: ADMIN,
  manager: MANAGER,
  team_lead: TEAM_LEAD,
  employee: EMPLOYEE,
};

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role][permission] !== undefined && roleMayHold(role, permission);
}
