import "server-only";
import { cache } from "react";
import { and, eq, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { db } from "../db/client";
import { auth } from "../auth/server";
import { UnauthenticatedError } from "../errors";
import { sessionPastAbsoluteLifetime } from "../auth/session-policy";
import { employees } from "@/modules/org/schema";
import { sessions } from "@/modules/identity/schema";
import { viewAsSessions } from "./schema";
import { loadActorForEmployee } from "./load-actor";
import type { Actor } from "./actor";
import type { Permission } from "./permissions";
import { can } from "./policy";
import { capViewAsActor } from "./view-as";

export { can, authorize, assertWritable, whereScoped, scopedEmployeeIds, scopeOf, hasAny } from "./policy";
export type { Actor, ActorDTO } from "./actor";
export { toActorDTO } from "./actor";
export type { Permission, Role, Scope } from "./permissions";

/**
 * Resolve the current request's Actor: valid Better Auth session → ACTIVE employee →
 * role + overrides + team scope. Re-checked on EVERY request (no cookie cache), so a
 * deactivated user is refused immediately. Honors read-only "view as" (RBAC-06).
 */
export const getActor = cache(async (): Promise<Actor | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  if (sessionPastAbsoluteLifetime(session.session.createdAt)) {
    // Absolute lifetime (PITFALLS A4): activity never extends a session past 7 days.
    await db.delete(sessions).where(eq(sessions.id, session.session.id));
    return null;
  }
  const [emp] = await db
    .select({ id: employees.id, status: employees.status })
    .from(employees)
    .where(eq(employees.userId, session.user.id))
    .limit(1);
  if (!emp || emp.status !== "active") return null;

  const self = await loadActorForEmployee(emp.id, { userId: session.user.id, sessionId: session.session.id });
  if (!self) return null;

  const [viewAs] = await db
    .select()
    .from(viewAsSessions)
    .where(and(eq(viewAsSessions.sessionId, session.session.id), isNull(viewAsSessions.endedAt)))
    .limit(1);
  if (viewAs && viewAs.impersonatorId === self.employeeId && self.permissions.has("impersonate")) {
    const target = await loadActorForEmployee(viewAs.targetEmployeeId, {
      userId: session.user.id,
      sessionId: session.session.id,
      readOnly: true,
      impersonator: { employeeId: self.employeeId, name: self.name },
    });
    if (target) return capViewAsActor(self, target);
  }
  return self;
});

/** For server actions, route handlers and services: throws if not signed in. */
export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new UnauthenticatedError();
  return actor;
}

/** For pages/layouts: redirects to /sign-in when there is no valid actor. */
export async function requirePageActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect("/sign-in");
  return actor;
}

/**
 * For pages and layouts gated on a permission: answers HTTP 403 with the "No access" screen
 * (`forbidden.tsx`) when the actor lacks it. Call it before any Suspense boundary (no
 * `loading.tsx` above the page) so the status is decided before the response streams.
 */
export async function requirePagePermission(permission: Permission): Promise<Actor> {
  const actor = await requirePageActor();
  if (!can(actor, permission)) forbidden();
  return actor;
}

export { systemActor } from "./system";
