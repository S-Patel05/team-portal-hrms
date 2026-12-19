/**
 * RBAC-06 "view as" ceiling. Pure (no DB access).
 *
 * A view-as actor never sees more than the impersonator could see on their own: each of the
 * target's permissions is kept only when the impersonator holds it at the same or a wider
 * scope. So `impersonate` is never a route to pricing (RBAC-03, PROP-04), compensation,
 * payroll, legal names (BUILD-CONTRACT §9) or anyone's HR record. `salary.self` (the target's
 * own pay) is kept only for an impersonator who may view compensation company-wide, and the
 * target's own legal name is shown only when the impersonator may see it.
 */
import type { Actor } from "./actor";
import { ROLE_RANK, SCOPE_RANK, isOrgOnlyPermission, type Permission, type Role, type Scope } from "./permissions";

const LEGAL_NAME_PERMS: readonly Permission[] = ["people.manage", "compensation.view", "payroll.prepare", "payroll.approve", "payroll.disburse", "payroll.publish"];

function heldScope(actor: Pick<Actor, "permissions">, p: Permission): Scope | null {
  const s = actor.permissions.get(p) ?? null;
  if (s && s !== "org" && isOrgOnlyPermission(p)) return null;
  return s;
}

/** Pure: the target's permissions capped at the impersonator's own. */
export function cappedViewAsPermissions(impersonator: Pick<Actor, "role" | "permissions">, target: Pick<Actor, "permissions">): Map<Permission, Scope> {
  const out = new Map<Permission, Scope>();
  for (const [p, scope] of target.permissions) {
    if (p === "salary.self") {
      if (heldScope(impersonator, "compensation.view") === "org") out.set(p, scope);
      continue;
    }
    const held = heldScope(impersonator, p);
    if (held && SCOPE_RANK[held] >= SCOPE_RANK[scope]) out.set(p, scope);
  }
  return out;
}

/** Pure: may an impersonator with `impersonatorRole` view as someone with `targetRole`? Only people ranked below them (a Super Admin may view as anyone). */
export function mayViewAs(impersonatorRole: Role, targetRole: Role | string): boolean {
  if (impersonatorRole === "super_admin") return true;
  const rank = ROLE_RANK[targetRole as Role];
  return rank !== undefined && rank < ROLE_RANK[impersonatorRole];
}

/** The view-as actor: the target's view with permissions capped at the impersonator's. */
export function capViewAsActor(impersonator: Actor, target: Actor): Actor {
  if (!mayViewAs(impersonator.role, target.role)) {
    // A session started before the rank rule (or a later promotion): show the impersonator's own view.
    return impersonator;
  }
  const seesLegalNames = impersonator.role === "super_admin" || LEGAL_NAME_PERMS.some((p) => impersonator.permissions.get(p) === "org");
  return {
    ...target,
    permissions: cappedViewAsPermissions(impersonator, target),
    impersonator: { employeeId: impersonator.employeeId, name: impersonator.name, seesLegalNames },
  };
}
