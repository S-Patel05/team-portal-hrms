/**
 * Pure policy evaluation: one rule definition drives both `can()` (single resource)
 * and `whereScoped()` (SQL predicate for lists). No DB access here.
 */
import { inArray, eq, sql, type SQL, type Column } from "drizzle-orm";
import type { Actor } from "./actor";
import { ForbiddenError, ReadOnlyError } from "../errors";
import {
  ROLE_PERMISSIONS,
  SCOPE_RANK,
  isOrgOnlyPermission,
  roleMayHold,
  type Permission,
  type Role,
  type Scope,
} from "./permissions";

export interface PermissionOverride {
  permission: Permission;
  effect: "grant" | "revoke";
  scope: Scope;
  expiresAt?: Date | null;
}

/** Role defaults + per-user overrides → effective permission map. */
export function resolvePermissions(
  role: Role,
  overrides: readonly PermissionOverride[] = [],
  now: Date = new Date(),
): Map<Permission, Scope> {
  const map = new Map<Permission, Scope>((Object.entries(ROLE_PERMISSIONS[role]) as [Permission, Scope][]).filter(([p]) => roleMayHold(role, p)));
  for (const o of overrides) {
    if (o.expiresAt && o.expiresAt <= now) continue;
    if (o.effect === "revoke") map.delete(o.permission);
  }
  for (const o of overrides) {
    if (o.expiresAt && o.expiresAt <= now) continue;
    // A narrow grant of a company-wide permission authorizes nothing (see ORG_ONLY_PERMISSIONS).
    if (o.effect === "grant" && o.scope !== "org" && isOrgOnlyPermission(o.permission)) continue;
    // Top-management permissions (FINX-01) are never effective below Super Admin, even when granted.
    if (o.effect === "grant" && !roleMayHold(role, o.permission)) continue;
    if (o.effect === "grant") {
      const current = map.get(o.permission);
      if (!current || SCOPE_RANK[o.scope] > SCOPE_RANK[current]) map.set(o.permission, o.scope);
    }
  }
  return map;
}

export interface Resource {
  /** The employee the resource belongs to (owner / subject). */
  employeeId?: string | null;
}

/**
 * The scope at which the actor holds `permission`, or null. Org-only permissions
 * (`ORG_ONLY_PERMISSIONS`) held at a narrower scope count as not held, even when an actor
 * was built without `resolvePermissions` (defense in depth).
 */
export function scopeOf(actor: Actor, permission: Permission): Scope | null {
  // FINX-01: finance, expenses, payroll administration and compensation are Super Admin only.
  if (!roleMayHold(actor.role, permission)) return null;
  const scope = actor.permissions.get(permission) ?? null;
  if (scope && scope !== "org" && isOrgOnlyPermission(permission)) return null;
  return scope;
}

/** Can the actor exercise `permission` (optionally on a resource owned by an employee)? */
export function can(actor: Actor, permission: Permission, resource?: Resource): boolean {
  const scope = scopeOf(actor, permission);
  if (!scope) return false;
  if (!resource || resource.employeeId === undefined) return true;
  const owner = resource.employeeId;
  if (scope === "org") return true;
  if (!owner) return false;
  if (owner === actor.employeeId) return true;
  if (scope === "team") return actor.teamScopeEmployeeIds.has(owner);
  return false;
}

/** Throwing form of `can`. */
export function authorize(actor: Actor, permission: Permission, resource?: Resource, message?: string): void {
  if (!can(actor, permission, resource)) {
    throw new ForbiddenError(message ?? "You do not have permission to do that.");
  }
}

/** Throws during read-only "view as" sessions. Call at the start of every mutation. */
export function assertWritable(actor: Actor): void {
  if (actor.readOnly) throw new ReadOnlyError();
}

/**
 * SQL predicate restricting a list query to rows the actor may see for `permission`,
 * given the column holding the owning employee id. Equivalent to `can()` per row.
 */
export function whereScoped(actor: Actor, permission: Permission, employeeIdColumn: Column | SQL): SQL {
  const scope = scopeOf(actor, permission);
  if (!scope) return sql`false`;
  if (scope === "org") return sql`true`;
  if (scope === "self") return eq(employeeIdColumn as Column, actor.employeeId);
  const ids = [...new Set([actor.employeeId, ...actor.teamScopeEmployeeIds])];
  return inArray(employeeIdColumn as Column, ids);
}

/** Employee ids within scope for `permission`, or "all" for org scope, or [] if none. */
export function scopedEmployeeIds(actor: Actor, permission: Permission): "all" | string[] {
  const scope = scopeOf(actor, permission);
  if (!scope) return [];
  if (scope === "org") return "all";
  if (scope === "self") return [actor.employeeId];
  return [...new Set([actor.employeeId, ...actor.teamScopeEmployeeIds])];
}

export function hasAny(actor: Actor, permissions: readonly Permission[]): boolean {
  return permissions.some((p) => scopeOf(actor, p) !== null);
}
