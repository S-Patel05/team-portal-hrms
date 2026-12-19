import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { ForbiddenError } from "@/platform/errors";
import { can } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import type { Permission } from "@/platform/authz/permissions";
import { employees } from "./schema";
import { hasPseudonym, legalFullName, legalWithWorkName, workName, type NameParts } from "./names";

/**
 * Legal-name visibility (BUILD-CONTRACT §9). The legal name is shown only to the person
 * themself and to holders of people.manage, compensation.view or any payroll.* permission
 * (Super Admins hold all of them). It never reaches client-facing output: exports, share
 * links, demos, proposals, specs or AI context use `workName()` / `employees.displayName`.
 */
export const LEGAL_NAME_PERMISSIONS: readonly Permission[] = [
  "people.manage",
  "compensation.view",
  "payroll.prepare",
  "payroll.approve",
  "payroll.disburse",
  "payroll.publish",
];

/**
 * May `actor` see the legal name of `employeeId`? With no `employeeId`: may they see legal
 * names company-wide (search, finance exports, unscoped run views)? That requires one of the
 * permissions at ORG scope; a self/team-scoped grant only covers the people in that scope.
 */
export function canSeeLegalName(actor: Actor, employeeId?: string | null): boolean {
  // A connected browser extension never receives a legal name, not even the person's own and
  // not for a Super Admin (EXT-10): its requests run as a scope-clamped actor (`via`).
  if (actor.via?.kind === "extension") return false;
  if (actor.role === "super_admin") return true;
  if (employeeId && employeeId === actor.employeeId && actor.impersonator?.seesLegalNames !== false) return true;
  if (employeeId) return LEGAL_NAME_PERMISSIONS.some((p) => can(actor, p, { employeeId }));
  return LEGAL_NAME_PERMISSIONS.some((p) => actor.permissions.get(p) === "org");
}

type Person = NameParts & { id: string };

/** The legal full name, or throws ForbiddenError when `actor` may not see it. */
export function legalName(employee: Person, actor: Actor): string {
  if (!canSeeLegalName(actor, employee.id)) throw new ForbiddenError("You cannot see this person’s legal name.");
  return legalFullName(employee);
}

/** The legal full name, or null when `actor` may not see it. */
export function legalNameOrNull(employee: Person, actor: Actor): string | null {
  return canSeeLegalName(actor, employee.id) ? legalFullName(employee) : null;
}

/** Legal name for authorized actors, else the work name (e.g. finance views by overridden grants). */
export function payrollName(employee: Person, actor: Actor): string {
  return canSeeLegalName(actor, employee.id) ? legalFullName(employee) : workName(employee);
}

/** "Rohan Mehta (Ravi M)" for authorized actors (internal payroll/HR tables), else the work name. */
export function legalAndWorkName(employee: Person, actor: Actor): string {
  return canSeeLegalName(actor, employee.id) ? legalWithWorkName(employee) : workName(employee);
}

// ------------------------------------------------------------------ SQL selectors
// Use ONLY in queries already authorized for payroll/HR (or via `payrollNameSql(actor)`).
// The column defaults to `employees`; pass an aliased table's columns for self-joins.

type NameCols = { firstName: typeof employees.firstName; lastName: typeof employees.lastName; workName: typeof employees.workName };

/** `first_name || ' ' || last_name`. */
export function legalNameSql(t: NameCols = employees): SQL<string> {
  return sql<string>`btrim(${t.firstName} || ' ' || ${t.lastName})`;
}

/** "Legal (Work)" when a distinct work name exists, else the legal name. */
export function legalWithWorkSql(t: NameCols = employees): SQL<string> {
  return sql<string>`CASE WHEN nullif(btrim(${t.workName}), '') IS NOT NULL AND lower(btrim(${t.workName})) <> lower(btrim(${t.firstName} || ' ' || ${t.lastName}))
    THEN btrim(${t.firstName} || ' ' || ${t.lastName}) || ' (' || btrim(${t.workName}) || ')'
    ELSE btrim(${t.firstName} || ' ' || ${t.lastName}) END`;
}

/** Legal name when `actor` may see legal names org-wide, else `display_name` (the work name). */
export function payrollNameSql(actor: Actor, t: NameCols & { displayName: typeof employees.displayName } = employees): SQL<string> {
  return canSeeLegalName(actor) ? legalNameSql(t) : sql<string>`${t.displayName}`;
}

// ------------------------------------------------------------------ client-facing canary

/**
 * Legal names that must never appear in client-facing output (BUILD-CONTRACT §9), for the
 * render-time canaries of exports, share snapshots, demos and AI context (the people-name
 * twin of the PROP-04 pricing canary). One entry per person who works under a pseudonym: the
 * legal full name and its reversed order ("Mehta Rohan"). Single name parts are NOT needles:
 * a legal first or last name alone is too common (clients, other staff) to block a render on.
 * A needle that equals somebody's work name is skipped (it may legitimately print).
 */
export async function legalNameNeedles(conn: DbOrTx = db): Promise<string[]> {
  const rows = await conn
    .select({ firstName: employees.firstName, lastName: employees.lastName, workName: employees.workName, displayName: employees.displayName })
    .from(employees);
  const workNames = new Set(rows.map((r) => r.displayName.trim().toLowerCase()).filter(Boolean));
  const out = new Set<string>();
  for (const r of rows) {
    if (!hasPseudonym(r)) continue;
    const full = legalFullName(r);
    const reversed = legalFullName({ firstName: r.lastName, lastName: r.firstName });
    for (const n of [full, reversed]) if (n.includes(" ") && !workNames.has(n.toLowerCase())) out.add(n);
  }
  return [...out];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The needles that occur in `text`: whole words, case-insensitive, any run of whitespace
 * (including the line breaks of extracted PDF text) between the name parts. Pure.
 */
export function findLegalNames(text: string, needles: readonly string[]): string[] {
  const t = text.normalize("NFKC");
  return needles.filter((n) => {
    const parts = n.trim().split(/\s+/).filter(Boolean).map(escapeRe);
    if (!parts.length) return false;
    return new RegExp(`(?<![\\p{L}\\p{N}])${parts.join("[\\s\\u00a0]+")}(?![\\p{L}\\p{N}])`, "iu").test(t);
  });
}

