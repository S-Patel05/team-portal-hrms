import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, or, gt, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { authorize, hasAny } from "@/platform/authz/policy";
import { permissionOverrides, viewAsSessions } from "@/platform/authz/schema";
import { ROLE_PERMISSIONS, type Permission, type Role } from "@/platform/authz/permissions";
import { notify } from "@/platform/notifications";
import { ForbiddenError } from "@/platform/errors";
import {
  changeRole,
  denyPermission,
  grantPermission,
  removePermissionOverride,
  startViewAs,
} from "@/platform/authz/grants";
import type { Actor } from "@/platform/authz/actor";
import { addAllowedEmail, revokeAllowedEmail } from "@/modules/identity/service";
import { getOwnerEmployeeId, transferOwnership } from "@/platform/authz/owner";
import { signInAttempts } from "@/modules/identity/schema";
import { allowedEmails, employees } from "../schema";
import { photoUrl } from "./shared";

/** Access overview (RBAC-02): every non-archived person, their role and active overrides. */
export async function listAccessOverview(actor: Actor) {
  authorize(actor, "roles.manage");
  const now = new Date();
  const [people, overrides, ownerId] = await Promise.all([
    db
      .select({
        id: employees.id,
        name: employees.displayName,
        code: employees.employeeCode,
        designation: employees.designation,
        role: employees.role,
        status: employees.status,
        photoFileId: employees.photoFileId,
      })
      .from(employees)
      .where(ne(employees.status, "archived"))
      .orderBy(asc(employees.displayName)),
    db
      .select({
        id: permissionOverrides.id,
        employeeId: permissionOverrides.employeeId,
        permission: permissionOverrides.permission,
        effect: permissionOverrides.effect,
        scope: permissionOverrides.scope,
        reason: permissionOverrides.reason,
        expiresAt: permissionOverrides.expiresAt,
        createdAt: permissionOverrides.createdAt,
        grantedByName: sql<string | null>`(select display_name from employees g where g.id = ${permissionOverrides.grantedBy})`,
      })
      .from(permissionOverrides)
      .where(and(isNull(permissionOverrides.revokedAt), or(isNull(permissionOverrides.expiresAt), gt(permissionOverrides.expiresAt, now))))
      .orderBy(desc(permissionOverrides.createdAt)),
    getOwnerEmployeeId(),
  ]);
  return people.map(({ photoFileId, ...p }) => ({
    ...p,
    role: p.role as Role,
    isOwner: p.id === ownerId,
    photoUrl: photoUrl(photoFileId),
    overrides: overrides.filter((o) => o.employeeId === p.id).map((o) => ({ ...o, permission: o.permission as Permission })),
  }));
}

/** Effective permissions for one person, explaining where each came from. */
export function explainPermissions(role: Role, overrides: { permission: Permission; effect: "grant" | "revoke"; scope: string }[]) {
  const fromRole = ROLE_PERMISSIONS[role];
  const revoked = new Set(overrides.filter((o) => o.effect === "revoke").map((o) => o.permission));
  const granted = new Map(overrides.filter((o) => o.effect === "grant").map((o) => [o.permission, o.scope]));
  return { fromRole, revoked, granted };
}

export async function changeEmployeeRole(actor: Actor, input: { employeeId: string; role: Role; reason?: string }) {
  await changeRole(actor, input);
  await notify({
    to: [input.employeeId],
    type: "system.access_changed",
    title: "Your role in the portal changed",
    body: input.reason ? `Reason: ${input.reason}` : undefined,
    href: "/profile",
    actorId: actor.employeeId,
  });
}

/** Transfer ownership to another active Super Admin (Owner only; BUILD-CONTRACT §10). */
export async function transferCompanyOwnership(actor: Actor, input: { toEmployeeId: string; confirmCode: string; reason?: string | null }) {
  const res = await transferOwnership(actor, input);
  await notify({
    to: [input.toEmployeeId],
    type: "system.access_changed",
    title: "You are now the Owner of the portal",
    body: "Only you can now demote or deactivate Super Admins, and you are the default authorized signatory.",
    href: "/profile",
    actorId: actor.employeeId,
  });
  return res;
}

export async function grantEmployeePermission(
  actor: Actor,
  input: { employeeId: string; permission: Permission; scope?: "self" | "team" | "org"; reason: string; expiresAt?: Date | null },
) {
  const row = await grantPermission(actor, input);
  await notify({
    to: [input.employeeId],
    type: "system.access_changed",
    title: "You were given additional access",
    body: `Permission: ${input.permission}${input.expiresAt ? ` until ${input.expiresAt.toISOString().slice(0, 10)}` : ""}.`,
    href: "/profile",
    actorId: actor.employeeId,
  });
  return row;
}

export async function denyEmployeePermission(actor: Actor, input: { employeeId: string; permission: Permission; reason: string }) {
  const row = await denyPermission(actor, input);
  await notify({ to: [input.employeeId], type: "system.access_changed", title: "Some of your access was removed", body: `Permission: ${input.permission}.`, href: "/profile", actorId: actor.employeeId });
  return row;
}

export async function removeOverride(actor: Actor, overrideId: string) {
  await removePermissionOverride(actor, overrideId);
}

// ------------------------------------------------------------------ alternate emails (AUTH-03 admin UI)

export async function listAllowlist(actor: Actor) {
  if (!hasAny(actor, ["people.manage", "roles.manage"])) throw new ForbiddenError();
  return db
    .select({
      id: allowedEmails.id,
      email: allowedEmails.email,
      note: allowedEmails.note,
      bound: sql<boolean>`${allowedEmails.googleSub} IS NOT NULL`,
      boundAt: allowedEmails.boundAt,
      createdAt: allowedEmails.createdAt,
      revokedAt: allowedEmails.revokedAt,
      employeeId: employees.id,
      employeeName: employees.displayName,
      employeeStatus: employees.status,
      addedByName: sql<string | null>`(select display_name from employees a where a.id = ${allowedEmails.addedBy})`,
    })
    .from(allowedEmails)
    .innerJoin(employees, eq(employees.id, allowedEmails.employeeId))
    .orderBy(sql`${allowedEmails.revokedAt} IS NOT NULL`, desc(allowedEmails.createdAt));
}

/** The person and every Super Admin are notified inside `addAllowedEmail` (same transaction). */
export async function allowlistEmail(actor: Actor, input: { employeeId: string; email: string; note?: string }) {
  return addAllowedEmail(actor, input);
}

export async function revokeAllowlistedEmail(actor: Actor, allowedEmailId: string) {
  await revokeAllowedEmail(actor, allowedEmailId);
}

// ------------------------------------------------------------------ view as (RBAC-06)

export async function beginViewAs(actor: Actor, targetEmployeeId: string, reason: string) {
  if (reason.trim().length < 5) throw new ForbiddenError("Say why you need to view the portal as this person.");
  await startViewAs(actor, targetEmployeeId, reason.trim());
}

export async function listViewAsHistory(actor: Actor, limit = 20) {
  authorize(actor, "impersonate");
  return db
    .select({
      id: viewAsSessions.id,
      reason: viewAsSessions.reason,
      startedAt: viewAsSessions.startedAt,
      endedAt: viewAsSessions.endedAt,
      impersonatorName: sql<string>`(select display_name from employees i where i.id = ${viewAsSessions.impersonatorId})`,
      targetName: sql<string>`(select display_name from employees t where t.id = ${viewAsSessions.targetEmployeeId})`,
    })
    .from(viewAsSessions)
    .orderBy(desc(viewAsSessions.startedAt))
    .limit(limit);
}

// ------------------------------------------------------------------ sign-in attempts (AUTH-04 visibility)

export async function listSignInAttempts(actor: Actor, opts: { outcome?: "allowed" | "denied"; limit?: number } = {}) {
  if (!hasAny(actor, ["audit.read", "roles.manage"])) throw new ForbiddenError();
  const rows = await db
    .select()
    .from(signInAttempts)
    .where(opts.outcome ? eq(signInAttempts.outcome, opts.outcome) : undefined)
    .orderBy(desc(signInAttempts.createdAt))
    .limit(Math.min(opts.limit ?? 50, 200));
  const ids = [...new Set(rows.map((r) => r.employeeId).filter((x): x is string => Boolean(x)))];
  const names = ids.length ? await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, ids)) : [];
  const byId = new Map(names.map((n) => [n.id, n.name]));
  return rows.map((r) => ({ ...r, employeeName: r.employeeId ? (byId.get(r.employeeId) ?? null) : null }));
}
