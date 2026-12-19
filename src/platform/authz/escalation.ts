import "server-only";
import { aliasedTable, and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { ForbiddenError } from "../errors";
import { permissionOverrides } from "./schema";
import { resolvePermissions, type PermissionOverride } from "./policy";
import { ROLE_LABELS as ROLE_LABEL, ROLE_PERMISSIONS, ROLE_RANK, SCOPE_RANK, isPermission, type Permission, type Role, type Scope } from "./permissions";
import type { Actor } from "./actor";

/**
 * Escalation guards shared by every access-changing service (PITFALLS A6):
 *  - rank: a non-Super-Admin may act only on people whose role ranks strictly BELOW their
 *    own (so one Admin cannot strip, deactivate or take over a peer Admin);
 *  - "only hand out what you hold": a non-Super-Admin may not give anyone (by role
 *    assignment, by restoring a denied permission, or by controlling their sign-in) a
 *    permission the actor does not hold at least as widely.
 * Super Admins and the system actor are exempt (the Owner rules in `owner.ts` still apply).
 */

function exempt(actor: Pick<Actor, "role" | "kind">): boolean {
  return actor.kind === "system" || actor.role === "super_admin";
}

/** Pure: does the actor rank strictly above a person with `targetRole`? */
export function outranks(actor: Pick<Actor, "role" | "kind">, targetRole: Role | string): boolean {
  if (exempt(actor)) return true;
  const rank = ROLE_RANK[targetRole as Role];
  return rank !== undefined && rank < ROLE_RANK[actor.role];
}

/** Throw unless the actor outranks the target (Super Admin / system always pass). */
export function assertOutranks(actor: Pick<Actor, "role" | "kind">, target: { role: Role | string }, message?: string): void {
  if (outranks(actor, target.role)) return;
  throw new ForbiddenError(message ?? `Only someone ranked above a ${ROLE_LABEL[target.role as Role] ?? "person"} can make that change. Ask a Super Admin.`);
}

/**
 * Pure: the permissions in `grants` that the actor does not hold at the same or a wider
 * scope. Empty for Super Admin / system actors.
 */
export function permissionsNotHeld(
  actor: Pick<Actor, "role" | "kind" | "permissions">,
  grants: ReadonlyMap<Permission, Scope> | Partial<Record<Permission, Scope>>,
): Permission[] {
  if (exempt(actor)) return [];
  const entries: [Permission, Scope][] =
    grants instanceof Map ? [...grants.entries()] : (Object.entries(grants) as [Permission, Scope][]);
  return entries
    .filter(([permission, scope]) => {
      const held = actor.permissions.get(permission);
      return !held || SCOPE_RANK[held] < SCOPE_RANK[scope];
    })
    .map(([p]) => p);
}

/**
 * Refuse (non-Super-Admin) assignment of a role whose DEFAULT permissions include one the
 * actor lacks: e.g. an Admin (no `pricing.view`, RBAC-03) cannot make anyone a Manager.
 */
export function assertCanAssignRole(actor: Pick<Actor, "role" | "kind" | "permissions">, role: Role): void {
  const missing = permissionsNotHeld(actor, ROLE_PERMISSIONS[role]);
  if (missing.length === 0) return;
  throw new ForbiddenError(
    `You cannot make someone a ${ROLE_LABEL[role]}: that role includes access you do not have (${missing.join(", ")}). Ask a Super Admin.`,
  );
}

/** Effective permissions of an employee, read on `conn` (role defaults plus live overrides). */
export async function effectivePermissionsOf(conn: DbOrTx, employeeId: string, role: Role): Promise<Map<Permission, Scope>> {
  const now = new Date();
  const rows = await conn
    .select({
      permission: permissionOverrides.permission,
      effect: permissionOverrides.effect,
      scope: permissionOverrides.scope,
      expiresAt: permissionOverrides.expiresAt,
    })
    .from(permissionOverrides)
    .where(
      and(
        eq(permissionOverrides.employeeId, employeeId),
        isNull(permissionOverrides.revokedAt),
        or(isNull(permissionOverrides.expiresAt), gt(permissionOverrides.expiresAt, now)),
      ),
    );
  const overrides: PermissionOverride[] = rows
    .filter((o) => isPermission(o.permission))
    .map((o) => ({ ...o, permission: o.permission as Permission, scope: o.scope as Scope }));
  return resolvePermissions(role, overrides, now);
}

/**
 * Controlling someone's sign-in (alternate Google email, work email) hands the actor that
 * person's whole identity, today AND after any later promotion or grant. It is therefore a
 * Super Admin change only (the Owner rules in `owner.ts` still apply on top): a check of
 * "outranks + holds everything the target holds" made once at allowlist time does not hold
 * later (the target can be promoted) and still lets one person act as two people in
 * maker-checker flows (payroll four-eyes). Non-Super-Admins cannot change their own sign-in
 * either: a hijacked session must not be able to add a persistent back door.
 */
export async function assertCanControlSignIn(
  _conn: DbOrTx,
  actor: Actor,
  target: { id: string; role: Role | string },
): Promise<void> {
  if (exempt(actor)) return;
  if (target.id === actor.employeeId) {
    throw new ForbiddenError("Ask a Super Admin to change how you sign in.");
  }
  throw new ForbiddenError("Only a Super Admin can change how someone else signs in.");
}

/** Pure: does `after` include any permission not in `before` at the same or a wider scope? */
export function accessWidened(before: ReadonlyMap<Permission, Scope>, after: ReadonlyMap<Permission, Scope>): boolean {
  for (const [p, scope] of after) {
    const had = before.get(p);
    if (!had || SCOPE_RANK[had] < SCOPE_RANK[scope]) return true;
  }
  return false;
}

/**
 * Close the time window on alternate sign-ins (AUTH-03): when a person's access widens
 * (role change, grant, removed deny), every live alternate Google email on them that was NOT
 * added by a (current) Super Admin is revoked, its Google binding removed and the person's
 * sessions ended; the person and every Super Admin are told. An alternate a non-Super-Admin
 * once added must never inherit access its adder could not hand out. Returns the number of
 * alternates revoked. Runs in the caller's transaction.
 */
export async function revokeUntrustedAlternates(tx: DbOrTx, actor: Actor, employeeId: string, reason: string): Promise<number> {
  const { allowedEmails, employees } = await import("@/modules/org/schema");
  const adder = aliasedTable(employees, "adder");
  const live = await tx
    .select({ id: allowedEmails.id, email: allowedEmails.email, googleSub: allowedEmails.googleSub, adderRole: adder.role })
    .from(allowedEmails)
    .leftJoin(adder, eq(adder.id, allowedEmails.addedBy))
    .where(and(eq(allowedEmails.employeeId, employeeId), isNull(allowedEmails.revokedAt)));
  const untrusted = live.filter((r) => r.adderRole !== "super_admin");
  if (untrusted.length === 0) return 0;
  const { accounts } = await import("@/modules/identity/schema");
  const { revokeAllSessions } = await import("@/modules/identity/service");
  const { audit } = await import("../audit");
  const { notify } = await import("../notifications");
  const revokedBy = actor.kind === "user" ? actor.employeeId : null;
  await tx
    .update(allowedEmails)
    .set({ revokedAt: new Date(), revokedBy })
    .where(inArray(allowedEmails.id, untrusted.map((r) => r.id)));
  const subs = untrusted.map((r) => r.googleSub).filter((s): s is string => Boolean(s));
  if (subs.length) await tx.delete(accounts).where(and(eq(accounts.providerId, "google"), inArray(accounts.accountId, subs)));
  const [emp] = await tx.select({ userId: employees.userId, displayName: employees.displayName }).from(employees).where(eq(employees.id, employeeId));
  const sessionsRevoked = emp?.userId ? await revokeAllSessions(tx, emp.userId) : 0;
  await audit(
    actor,
    "auth.allowlist.auto_revoke",
    { type: "employee", id: employeeId },
    { allowedEmailIds: untrusted.map((r) => r.id), reason, sessionsRevoked },
    { tx, sensitive: true },
  );
  const superAdmins = await tx
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.role, "super_admin"), eq(employees.status, "active")));
  await notify(
    {
      to: [employeeId, ...superAdmins.map((s) => s.id).filter((id) => id !== employeeId)],
      type: "system.access_changed",
      title: `Alternate sign-in removed for ${emp?.displayName ?? "a person"}`,
      body: `${untrusted.map((r) => r.email).join(", ")} can no longer sign in: their access changed, and only a Super Admin can allow a personal Google account. A Super Admin can add it again from Admin › Access.`,
      href: "/admin/access",
      entity: { type: "employee", id: employeeId },
      actorId: revokedBy,
      email: true,
    },
    tx,
  );
  return untrusted.length;
}
