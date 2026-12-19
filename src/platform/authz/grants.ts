import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { audit } from "../audit";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "../errors";
import { employees } from "@/modules/org/schema";
import { permissionOverrides, viewAsSessions } from "./schema";
import { assertWritable, authorize } from "./policy";
import { ROLE_RANK, isOrgOnlyPermission, isPermission, isSuperAdminOnlyGrant, roleMayHold, type Permission, type Role, type Scope } from "./permissions";
import type { Actor } from "./actor";
import { assertOwnerRules } from "./owner";
import { mayViewAs } from "./view-as";
import { accessWidened, assertCanAssignRole, assertOutranks, effectivePermissionsOf, revokeUntrustedAlternates } from "./escalation";

/** Was this override set by someone who is (currently) a Super Admin? */
async function grantedBySuperAdmin(tx: DbOrTx, grantedBy: string | null): Promise<boolean> {
  if (!grantedBy) return false;
  const [grantor] = await tx.select({ role: employees.role }).from(employees).where(eq(employees.id, grantedBy));
  return grantor?.role === "super_admin";
}

/**
 * Granting or denying replaces the person's live override for that permission, which is a
 * removal of it: a non-Super-Admin may not replace an override a Super Admin set.
 */
async function assertNoSuperAdminOverride(tx: DbOrTx, actor: Actor, employeeId: string, permission: Permission) {
  if (actor.role === "super_admin" || actor.kind === "system") return;
  const live = await tx
    .select({ grantedBy: permissionOverrides.grantedBy })
    .from(permissionOverrides)
    .where(and(eq(permissionOverrides.employeeId, employeeId), eq(permissionOverrides.permission, permission), isNull(permissionOverrides.revokedAt)));
  for (const o of live) {
    if (await grantedBySuperAdmin(tx, o.grantedBy)) {
      throw new ForbiddenError("A Super Admin set this person’s access to that permission. Ask a Super Admin to change it.");
    }
  }
}

/**
 * RBAC-02 data layer with escalation guards (PITFALLS A6):
 *  - only holders of `roles.manage` change roles/grants;
 *  - an actor may grant only permissions they hold themselves (Super Admin may grant any);
 *  - only Super Admin may touch a Super Admin or assign the super_admin role;
 *  - Owner rules (BUILD-CONTRACT §10, `owner.ts`): any Super Admin may grant Super Admin,
 *    only the Owner demotes a Super Admin or changes a Super Admin's grants, and nobody
 *    changes the Owner's role or access;
 *  - the last active Super Admin cannot be demoted;
 *  - rank (`escalation.ts`): a non-Super-Admin acts only on people ranked strictly below
 *    them, so an Admin cannot strip or grant access on a peer Admin;
 *  - a non-Super-Admin cannot hand out access they lack by other routes either: assigning
 *    a role whose defaults include it, or removing a deny of it (RBAC-03: an Admin without
 *    `pricing.view` cannot make a Manager or restore a Manager's denied pricing access),
 *    and cannot replace or remove an override a Super Admin set.
 */
export async function grantPermission(
  actor: Actor,
  input: { employeeId: string; permission: Permission; scope?: Scope; reason: string; expiresAt?: Date | null },
) {
  authorize(actor, "roles.manage");
  assertWritable(actor);
  if (actor.role !== "super_admin" && !actor.permissions.has(input.permission)) {
    throw new ForbiddenError("You can only grant permissions you hold.");
  }
  if (input.permission === "pricing.share_external" && actor.role !== "super_admin") {
    throw new ForbiddenError("Only a Super Admin can grant external pricing shares.");
  }
  if (isSuperAdminOnlyGrant(input.permission) && actor.role !== "super_admin" && actor.kind !== "system") {
    // Payroll four-eyes: who may make or check a run is a Super Admin decision.
    throw new ForbiddenError("Only a Super Admin can grant finance, payroll or compensation permissions.");
  }
  if (input.scope && input.scope !== "org" && isOrgOnlyPermission(input.permission)) {
    // A narrower grant would be ignored (the data is company-wide), so refuse it outright.
    throw new DomainError("This permission applies to the whole company. Grant it company-wide or not at all.", { scope: ["Must be company-wide"] });
  }
  return db.transaction(async (tx) => {
    const [target] = await tx.select({ id: employees.id, role: employees.role }).from(employees).where(eq(employees.id, input.employeeId));
    if (!target) throw new NotFoundError("Employee not found.");
    if (target.role === "super_admin" && actor.role !== "super_admin") throw new ForbiddenError();
    if (target.id === actor.employeeId && actor.role !== "super_admin") throw new ForbiddenError("You cannot grant yourself permissions.");
    if (!roleMayHold(target.role as Role, input.permission)) {
      // FINX-01: a grant below Super Admin would never take effect, so refuse it with the reason.
      throw new DomainError("Finance, expenses, payroll and compensation are for Super Admins only. Everyone else sees only their own salary.", { permission: ["Super Admins only"] });
    }
    assertOutranks(actor, target);
    await assertOwnerRules(tx, actor, target, "access");
    await assertNoSuperAdminOverride(tx, actor, target.id, input.permission);
    const before = await effectivePermissionsOf(tx, target.id, target.role as Role);
    await tx
      .update(permissionOverrides)
      .set({ revokedAt: new Date(), revokedBy: actor.employeeId })
      .where(and(eq(permissionOverrides.employeeId, target.id), eq(permissionOverrides.permission, input.permission), isNull(permissionOverrides.revokedAt)));
    const [row] = await tx
      .insert(permissionOverrides)
      .values({
        employeeId: target.id,
        permission: input.permission,
        effect: "grant",
        scope: input.scope ?? "org",
        reason: input.reason,
        grantedBy: actor.employeeId,
        expiresAt: input.expiresAt ?? null,
      })
      .returning();
    await audit(actor, "permission.grant", { type: "employee", id: target.id }, { permission: input.permission, scope: input.scope ?? "org", overrideId: row.id }, { tx, sensitive: true });
    if (accessWidened(before, await effectivePermissionsOf(tx, target.id, target.role as Role))) {
      await revokeUntrustedAlternates(tx, actor, target.id, "permission.grant");
    }
    return row;
  });
}

/** Remove a role-default permission from a user (effect = revoke). */
export async function denyPermission(actor: Actor, input: { employeeId: string; permission: Permission; reason: string }) {
  authorize(actor, "roles.manage");
  assertWritable(actor);
  return db.transaction(async (tx) => {
    const [target] = await tx.select({ id: employees.id, role: employees.role }).from(employees).where(eq(employees.id, input.employeeId));
    if (!target) throw new NotFoundError("Employee not found.");
    if (target.role === "super_admin" && actor.role !== "super_admin") throw new ForbiddenError();
    assertOutranks(actor, target);
    await assertOwnerRules(tx, actor, target, "access");
    await assertNoSuperAdminOverride(tx, actor, target.id, input.permission);
    await tx
      .update(permissionOverrides)
      .set({ revokedAt: new Date(), revokedBy: actor.employeeId })
      .where(and(eq(permissionOverrides.employeeId, target.id), eq(permissionOverrides.permission, input.permission), isNull(permissionOverrides.revokedAt)));
    const [row] = await tx
      .insert(permissionOverrides)
      .values({ employeeId: target.id, permission: input.permission, effect: "revoke", scope: "org", reason: input.reason, grantedBy: actor.employeeId })
      .returning();
    await audit(actor, "permission.deny", { type: "employee", id: target.id }, { permission: input.permission, overrideId: row.id }, { tx, sensitive: true });
    return row;
  });
}

/** Withdraw an override (grant or deny) — restores the role default. */
export async function removePermissionOverride(actor: Actor, overrideId: string) {
  authorize(actor, "roles.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(permissionOverrides).where(eq(permissionOverrides.id, overrideId));
    if (!row) throw new NotFoundError();
    if (row.revokedAt) return;
    const [target] = await tx.select({ id: employees.id, role: employees.role }).from(employees).where(eq(employees.id, row.employeeId));
    if (target?.role === "super_admin" && actor.role !== "super_admin") throw new ForbiddenError();
    if (target) {
      assertOutranks(actor, target);
      await assertOwnerRules(tx, actor, target, "access");
    }
    if (actor.role !== "super_admin" && actor.kind !== "system") {
      // Removing a deny restores the permission: only for permissions the actor holds.
      if (!isPermission(row.permission) || !actor.permissions.has(row.permission)) {
        throw new ForbiddenError("You can only change overrides for permissions you hold.");
      }
      if (await grantedBySuperAdmin(tx, row.grantedBy)) throw new ForbiddenError("A Super Admin set this override. Ask a Super Admin to remove it.");
      if (row.effect === "revoke" && isSuperAdminOnlyGrant(row.permission)) {
        throw new ForbiddenError("Only a Super Admin can restore finance, payroll or compensation permissions.");
      }
    }
    const before = target ? await effectivePermissionsOf(tx, target.id, target.role as Role) : null;
    await tx.update(permissionOverrides).set({ revokedAt: new Date(), revokedBy: actor.employeeId }).where(eq(permissionOverrides.id, overrideId));
    await audit(actor, "permission.override.remove", { type: "employee", id: row.employeeId }, { permission: row.permission, effect: row.effect, overrideId }, { tx, sensitive: true });
    if (target && before && accessWidened(before, await effectivePermissionsOf(tx, target.id, target.role as Role))) {
      await revokeUntrustedAlternates(tx, actor, target.id, "permission.override.remove");
    }
  });
}

export async function changeRole(actor: Actor, input: { employeeId: string; role: Role; reason?: string }) {
  authorize(actor, "roles.manage");
  assertWritable(actor);
  if (input.role === "super_admin" && actor.role !== "super_admin") throw new ForbiddenError("Only a Super Admin can assign Super Admin.");
  if (actor.role !== "super_admin" && ROLE_RANK[input.role] >= ROLE_RANK[actor.role]) {
    throw new ForbiddenError("You can only assign roles below your own.");
  }
  assertCanAssignRole(actor, input.role);
  return db.transaction(async (tx) => {
    const [target] = await tx.select().from(employees).where(eq(employees.id, input.employeeId)).for("update");
    if (!target) throw new NotFoundError("Employee not found.");
    if (target.role === input.role) throw new ConflictError("The employee already has that role.");
    // Promoting anyone (any Super Admin may grant Super Admin) is checked above; demoting a
    // Super Admin is the Owner's call, and the Owner's own role never changes here.
    await assertOwnerRules(tx, actor, target, "demote");
    if (target.role === "super_admin") {
      if (actor.role !== "super_admin") throw new ForbiddenError();
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(employees)
        .where(and(eq(employees.role, "super_admin"), eq(employees.status, "active")));
      if ((r?.n ?? 0) <= 1) throw new DomainError("You cannot demote the last active Super Admin.");
    }
    if (actor.role !== "super_admin" && ROLE_RANK[target.role] >= ROLE_RANK[actor.role]) throw new ForbiddenError();
    const before = await effectivePermissionsOf(tx, target.id, target.role as Role);
    await tx.update(employees).set({ role: input.role }).where(eq(employees.id, target.id));
    await audit(actor, "role.change", { type: "employee", id: target.id }, { from: target.role, to: input.role, reason: input.reason ?? null }, { tx, sensitive: true });
    if (accessWidened(before, await effectivePermissionsOf(tx, target.id, input.role))) {
      await revokeUntrustedAlternates(tx, actor, target.id, "role.change");
    }
  });
}

export async function listOverrides(actor: Actor, employeeId: string) {
  authorize(actor, "roles.manage");
  return db
    .select()
    .from(permissionOverrides)
    .where(eq(permissionOverrides.employeeId, employeeId))
    .orderBy(sql`${permissionOverrides.createdAt} DESC`);
}

/** RBAC-06: begin a read-only "view as" session (audited). */
export async function startViewAs(actor: Actor, targetEmployeeId: string, reason?: string) {
  if (actor.impersonator) throw new DomainError("Stop the current view-as session first.");
  authorize(actor, "impersonate");
  if (!actor.sessionId) throw new ForbiddenError();
  if (targetEmployeeId === actor.employeeId) throw new DomainError("You are already viewing as yourself.");
  await db.transaction(async (tx) => {
    const [target] = await tx.select({ id: employees.id, status: employees.status, role: employees.role }).from(employees).where(eq(employees.id, targetEmployeeId));
    if (!target || target.status !== "active") throw new NotFoundError("Employee not found or inactive.");
    if (!mayViewAs(actor.role, target.role)) {
      throw new ForbiddenError("You can only view as people ranked below you. Ask a Super Admin.");
    }
    await tx.update(viewAsSessions).set({ endedAt: new Date() }).where(and(eq(viewAsSessions.sessionId, actor.sessionId!), isNull(viewAsSessions.endedAt)));
    await tx.insert(viewAsSessions).values({ sessionId: actor.sessionId!, impersonatorId: actor.employeeId, targetEmployeeId, reason: reason ?? null });
    await audit(actor, "impersonate.start", { type: "employee", id: targetEmployeeId }, { reason: reason ?? null }, { tx, sensitive: true });
  });
}

/** End "view as". Callable while read-only (the actor is the impersonated view). */
export async function stopViewAs(actor: Actor) {
  if (!actor.sessionId) return;
  await db.transaction(async (tx) => {
    const ended = await tx
      .update(viewAsSessions)
      .set({ endedAt: new Date() })
      .where(and(eq(viewAsSessions.sessionId, actor.sessionId!), isNull(viewAsSessions.endedAt)))
      .returning({ target: viewAsSessions.targetEmployeeId, impersonator: viewAsSessions.impersonatorId });
    if (ended[0]) {
      await audit(
        { ...actor, employeeId: ended[0].impersonator, impersonator: null, readOnly: false },
        "impersonate.stop",
        { type: "employee", id: ended[0].target },
        {},
        { tx, sensitive: true },
      );
    }
  });
}
