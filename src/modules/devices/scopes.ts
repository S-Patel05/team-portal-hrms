/**
 * Extension scopes → portal permissions (EXT-01, EXT-10). Pure: unit-tested without a database.
 *
 * A connected browser acts as its person, but only through these "self" permissions, and only
 * where the person holds them in the portal (scope ∩ role). Whatever the role, a connection can
 * never hold pricing, compensation, payroll, people management, impersonation, vault, settings,
 * roles, finance or engine permissions: `clampToScopes` drops everything not listed here, so the
 * services' own `can()` checks refuse them.
 */
import { EXT_SCOPES, type ExtScope } from "@/contracts/ext";
import type { Actor } from "@/platform/authz/actor";
import type { Permission, Scope } from "@/platform/authz/permissions";

export const SCOPE_PERMISSIONS: Record<ExtScope, readonly Permission[]> = {
  attendance: ["attendance.self"],
  presence: ["presence.self"],
  tasks: ["tasks.self"],
  leave: ["leave.self"],
  // Deciding stays with the approvals kernel (listed approver or delegate) like in the portal;
  // these keep the approver's own permission checks (e.g. correction rules) intact.
  approvals: ["leave.approve", "attendance.team.approve"],
  // Own rows only (recipient = the person); no permission involved.
  notifications: [],
  // The report's prefill reads the person's OWN action-item activity (`dayActivityFor`, which
  // checks tasks.self). Routes still check the connection's scopes first, so an eod-only
  // connection cannot call the /tasks endpoints.
  eod: ["eod.self", "tasks.self"],
  // Chat access is membership-based; no permission is added.
  chat: [],
  // My space is owner-only (no permission opens anyone else’s); the service checks this scope itself.
  myspace: [],
};

/** Permissions no extension connection may ever hold (checked by tests against SCOPE_PERMISSIONS). */
export const NEVER_EXTENSION_PERMISSIONS: readonly Permission[] = [
  "pricing.view",
  "pricing.share_external",
  "compensation.view",
  "compensation.manage",
  "payroll.prepare",
  "payroll.approve",
  "payroll.disburse",
  "payroll.publish",
  "salary.self",
  "finance.view",
  "finance.manage",
  "expenses.manage",
  "expenses.approve",
  "people.manage",
  "roles.manage",
  "impersonate",
  "vault.manage",
  "ai.manage",
  "settings.manage",
  "audit.read",
  "proposals.read",
  "proposals.manage",
];

export function isExtScope(value: string): value is ExtScope {
  return (EXT_SCOPES as readonly string[]).includes(value);
}

/** "tasks leave bogus" → ["tasks", "leave"] (unknown names dropped, order fixed, no duplicates). All scopes when empty. */
export function parseScopes(raw: string | readonly string[] | null | undefined): ExtScope[] {
  const parts = typeof raw === "string" ? raw.split(/[\s,]+/) : (raw ?? []);
  const wanted = new Set(parts.map((p) => p.trim().toLowerCase()).filter(Boolean));
  if (wanted.size === 0) return [...EXT_SCOPES];
  return EXT_SCOPES.filter((s) => wanted.has(s));
}

/** The permissions a set of scopes can ever reach. */
export function permissionsForScopes(scopes: readonly string[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const s of scopes) if (isExtScope(s)) for (const p of SCOPE_PERMISSIONS[s]) out.add(p);
  return out;
}

/**
 * The Actor for a request made with a connection's access token: the person's own (freshly
 * loaded) actor with permissions clamped to the connection's scopes. Never read-only, never a
 * "view as" (connections are minted from the person's own session only).
 */
export function clampToScopes(actor: Actor, grant: { id: string; scopes: readonly string[] }): Actor {
  const allowed = permissionsForScopes(grant.scopes);
  const permissions = new Map<Permission, Scope>();
  for (const [p, scope] of actor.permissions) if (allowed.has(p)) permissions.set(p, scope);
  return {
    ...actor,
    sessionId: null,
    permissions,
    readOnly: false,
    impersonator: null,
    via: { kind: "extension", grantId: grant.id, scopes: [...grant.scopes] },
  };
}

/** Does the connection carry `scope`? */
export function grantHasScope(grant: { scopes: readonly string[] }, scope: ExtScope): boolean {
  return grant.scopes.includes(scope);
}
